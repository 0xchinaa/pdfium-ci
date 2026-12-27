// 81-cand-jit-stale-view.js
// Candidate probe: an optimized function that keeps a typed-array element access
// across a change to the view's backing store made by a different function - a grow,
// a detach, or a replacement buffer. The feedback vector holds the receiver's map and,
// in optimized code, the data pointer; the question is whether every path that can
// invalidate that pointer (resize that reallocates, transfer that frees the store,
// a new view) actually reaches the optimized code before it reads or writes.
// A miss is a use-after-free: reads of freed memory, or writes into a store that now
// belongs to another buffer.
// No flags: warmup is ordinary repeated calls, and the final reproducer must not need
// --allow-natives-syntax.

(function () {
  'use strict';
  const ID = 'CANDIDATE-81-jit-stale-view';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }

  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  const BIG = 1 << 20;

  // The hot functions. Each is warmed on a fixed-size view so the optimized tier sees
  // a stable map, then called after another function changed the backing store.
  function loadAt(ta, i) { return ta[i]; }
  function storeAt(ta, i, v) { ta[i] = v; }
  function lastByte(ta) { return ta[ta.length - 1]; }
  function setLast(ta, v) { ta[ta.length - 1] = v; }
  function sumRange(ta, n) { let s = 0; for (let k = 0; k < n; k++) s += ta[k]; return s; }

  function warm() {
    const fixed = new Uint8Array(64);
    for (let i = 0; i < 64; i++) fixed[i] = i + 1;
    for (let k = 0; k < 20000; k++) {
      loadAt(fixed, k & 63);
      storeAt(fixed, k & 63, k & 0xff);
      lastByte(fixed);
      setLast(fixed, k & 0xff);
      sumRange(fixed, 64);
    }
  }
  warm();

  // A. grow the buffer in another function, then read through the already-optimized
  //    function: the new tail must read as 0, the live prefix must be intact.
  run('A', function () {
    const ab = new ArrayBuffer(64, { maxByteLength: BIG });
    const ta = new Uint8Array(ab);
    for (let i = 0; i < 64; i++) ta[i] = i + 1;
    loadAt(ta, 0);                       // touch it at this map
    ab.resize(BIG);                      // realloc in a different frame
    const tail = loadAt(ta, BIG - 1);
    const head = loadAt(ta, 40);
    print('OBS-A load after grow tail=' + tail + ' head=' + head + ' len=' + ta.length);
    expect(tail === 0, 'A tail after grow=' + tail + ' (expected 0)');
    expect(head === 41, 'A head after grow=' + head + ' (expected 41)');
  });

  // B. detach in another function, then read through the optimized function. A read of
  //    freed memory is the failure; undefined is the correct answer.
  run('B', function () {
    const ab = new ArrayBuffer(64);
    const ta = new Uint8Array(ab);
    for (let i = 0; i < 64; i++) ta[i] = i + 1;
    loadAt(ta, 0);
    ab.transfer();                       // frees the store, returns a new buffer
    let v = 'none', threw = null;
    try { v = loadAt(ta, 40); } catch (e) { threw = e.name; }
    print('OBS-B load after detach value=' + v + ' threw=' + threw + ' len=' + ta.length);
    expect(threw !== null || v === undefined, 'B read after detach returned ' + v);
  });

  // C. detach, then write through the optimized function. Nothing may be written into
  //    the transferred store; the new buffer's bytes must stay as they were.
  run('C', function () {
    const ab = new ArrayBuffer(64);
    const ta = new Uint8Array(ab);
    for (let i = 0; i < 64; i++) ta[i] = 0x11;
    storeAt(ta, 0, 0x22);
    const nb = ab.transfer();
    let threw = null;
    try { storeAt(ta, 40, 0x99); } catch (e) { threw = e.name; }
    const bytes = new Uint8Array(nb);
    let leaked = -1;
    for (let i = 0; i < bytes.length; i++) if (bytes[i] === 0x99) { leaked = i; break; }
    print('OBS-C store after detach threw=' + threw + ' leaked=' + leaked + ' len=' + ta.length);
    expect(leaked === -1, 'C write reached the transferred store at ' + leaked);
  });

  // D. a length-dependent store after the buffer grew: setLast must write the byte at
  //    the new end, and the byte before it must be untouched.
  run('D', function () {
    const ab = new ArrayBuffer(64, { maxByteLength: 4096 });
    const ta = new Uint8Array(ab);
    setLast(ta, 0x11);
    ab.resize(4096);
    setLast(ta, 0x77);
    const u8 = new Uint8Array(ab);
    print('OBS-D setLast after grow last=' + u8[4095] + ' at63=' + u8[63] + ' len=' + ta.length);
    expect(u8[4095] === 0x77, 'D last byte=' + u8[4095] + ' (expected 119)');
    expect(u8[63] === 0x11, 'D byte 63=' + u8[63] + ' (expected 17)');
  });

  // E. sumRange over the grown buffer: the loop bound is passed in, so this checks that
  //    the optimized element load reads the new store and not a stale pointer.
  run('E', function () {
    const ab = new ArrayBuffer(64, { maxByteLength: BIG });
    const ta = new Uint8Array(ab);
    for (let i = 0; i < 64; i++) ta[i] = 1;
    ab.resize(1024);
    const s = sumRange(ta, 1024);
    print('OBS-E sumRange after grow sum=' + s + ' len=' + ta.length);
    expect(s === 64, 'E sum=' + s + ' (expected 64: 64 live ones and 960 zeroed tail bytes)');
  });

  // F. the same functions called with a view whose buffer was replaced by a fresh one
  //    (map-compatible, different backing store) to make sure the pointer is reloaded.
  run('F', function () {
    const ab = new ArrayBuffer(64, { maxByteLength: 4096 });
    const ta = new Uint8Array(ab);
    for (let i = 0; i < 64; i++) ta[i] = 3;
    loadAt(ta, 0);
    ab.resize(4096);                     // realloc
    const fresh = new Uint8Array(ab);    // a second view on the same store
    fresh[4000] = 0x5c;
    const v = loadAt(ta, 4000);
    print('OBS-F load through old view after realloc value=' + v);
    expect(v === 0x5c, 'F read ' + v + ' (expected 92)');
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('81-ok');
  }
})();
