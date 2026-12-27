// 80-cand-jit-grow-realloc.js
// Candidate probe: the grow direction through optimized code rather than through a
// builtin. Probe 79 showed the builtins re-read what they need after user code grows a
// resizable buffer; this one asks the same of TurboFan/Maglev, where the dangerous
// shape is a data pointer or a length loaded once and then reused across a call that
// reallocated the backing store. A write through a stale pointer after a grow is a
// write into freed memory, which ASAN reports; a write past the end is caught by the
// harness only if it lands outside the allocation.
// Shapes: a store whose value expression grows the buffer, a loop whose bound is
// ta.length and whose body calls a callback that grows it, the same for a plain
// JSArray grown into new capacity, a DataView store whose offset conversion grows the
// buffer, and a load after a grow in the same optimized function.
// No flags: everything is warmed up with ordinary calls so the optimized tiers engage
// on their own, and the final reproducer must not need --allow-natives-syntax.

(function () {
  'use strict';
  const ID = 'CANDIDATE-80-jit-grow-realloc';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }

  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  const BIG = 1 << 20;

  // A. ta[i] = grower() : the value expression runs user code that reallocates the
  //    store the store is about to write into.
  function storeA(ta, i, grower) { ta[i] = grower(); }

  run('A', function () {
    const small = new Uint8Array(64);
    for (let k = 0; k < 20000; k++) storeA(small, k & 63, function () { return 7; });

    const ab = new ArrayBuffer(64, { maxByteLength: BIG });
    const ta = new Uint8Array(ab);
    for (let i = 0; i < 64; i++) ta[i] = i;
    let grew = false;
    const grower = function () { if (!grew) { grew = true; ab.resize(BIG); } return 0x5a; };
    let threw = null;
    try { storeA(ta, 32, grower); } catch (e) { threw = e.name; }
    const u8 = new Uint8Array(ab);
    print('OBS-A store across grow grew=' + grew + ' threw=' + threw + ' len=' + ta.length +
          ' b32=' + u8[32] + ' b31=' + u8[31] + ' tail0=' + u8[BIG - 1]);
    expect(u8[32] === 0x5a, 'A store did not land at 32, got ' + u8[32]);
    expect(u8[31] === 31, 'A neighbouring byte changed, got ' + u8[31]);
  });

  // B. a loop bounded by ta.length whose body calls back into user code that grows the
  //    buffer. The bound is a load; a cached data pointer across the call is the bug.
  function loopB(ta, cb) {
    let n = 0;
    for (let k = 0; k < ta.length; k++) { ta[k] = cb(k); n++; }
    return n;
  }

  run('B', function () {
    const small = new Uint8Array(64);
    for (let k = 0; k < 20000; k++) loopB(small, function (i) { return i & 0xff; });

    const ab = new ArrayBuffer(64, { maxByteLength: 4096 });
    const ta = new Uint8Array(ab);
    let grownAt = -1;
    const n = loopB(ta, function (k) {
      if (k === 2 && grownAt < 0) { grownAt = k; ab.resize(4096); }
      return 0x33;
    });
    const u8 = new Uint8Array(ab);
    let wrong = -1;
    for (let i = 0; i < n; i++) if (u8[i] !== 0x33) { wrong = i; break; }
    print('OBS-B loop across grow iterations=' + n + ' grownAt=' + grownAt + ' len=' + ta.length +
          ' wrongAt=' + wrong + ' b0=' + u8[0] + ' last=' + u8[4095]);
    expect(wrong === -1, 'B loop wrote a wrong byte at ' + wrong);
  });

  // C. the same loop shape on a plain JSArray that the callback grows into new
  //    capacity (elements store realloc).
  function loopC(a, cb) {
    let n = 0;
    for (let k = 0; k < a.length; k++) { a[k] = cb(k); n++; }
    return n;
  }

  run('C', function () {
    const small = [];
    for (let i = 0; i < 64; i++) small.push(i);
    for (let k = 0; k < 20000; k++) loopC(small, function (i) { return i & 0xff; });

    const a = [];
    for (let i = 0; i < 64; i++) a.push(i);
    let grewAt = -1;
    const n = loopC(a, function (k) {
      if (k === 2 && grewAt < 0) { grewAt = k; for (let j = 0; j < 100000; j++) a.push(j); }
      return 0x44;
    });
    print('OBS-C array loop across grow iterations=' + n + ' grownAt=' + grewAt +
          ' length=' + a.length + ' a0=' + a[0] + ' a63=' + a[63]);
    expect(a.length === 100064, 'C length=' + a.length + ' (expected 100064)');
    let bad = -1;
    for (let i = 0; i < 64; i++) if (a[i] !== 0x44) { bad = i; break; }
    expect(bad === -1, 'C element ' + bad + ' is ' + a[bad] + ' (expected 68)');
  });

  // D. a DataView store whose offset conversion grows the buffer.
  function storeD(dv, off, v) { dv.setUint8(off, v); }

  run('D', function () {
    const ab0 = new ArrayBuffer(64);
    const dv0 = new DataView(ab0);
    for (let k = 0; k < 20000; k++) storeD(dv0, k & 63, 9);

    const ab = new ArrayBuffer(64, { maxByteLength: BIG });
    const dv = new DataView(ab);
    let threw = null;
    try {
      storeD(dv, { valueOf: function () { ab.resize(BIG); return 40; } }, 0x66);
    } catch (e) { threw = e.name; }
    const u8 = new Uint8Array(ab);
    print('OBS-D dataview store across grow threw=' + threw + ' len=' + ab.byteLength +
          ' b40=' + u8[40] + ' b39=' + u8[39]);
    if (threw === null) expect(u8[40] === 0x66, 'D store did not land at 40, got ' + u8[40]);
  });

  // E. a load in the same optimized function after the buffer grew: the index is
  //    computed before the call, the load happens after it.
  function loadE(ta, i, grower) { grower(); return ta[i]; }

  run('E', function () {
    const small = new Uint8Array(64);
    for (let i = 0; i < 64; i++) small[i] = i;
    for (let k = 0; k < 20000; k++) loadE(small, k & 63, function () { return 0; });

    const ab = new ArrayBuffer(64, { maxByteLength: BIG });
    const ta = new Uint8Array(ab);
    for (let i = 0; i < 64; i++) ta[i] = i + 1;
    let grew = false;
    const v = loadE(ta, 40, function () { if (!grew) { grew = true; ab.resize(BIG); } });
    print('OBS-E load across grow grew=' + grew + ' value=' + v + ' len=' + ta.length);
    expect(v === 41, 'E load after grow returned ' + v + ' (expected 41)');
  });

  // F. the loop again, but the grow happens inside the callback through a helper the
  //    engine may have inlined during warmup.
  function helperGrow(ab, size) { ab.resize(size); }
  function loopF(ta, ab, cb) {
    for (let k = 0; k < ta.length; k++) { ta[k] = cb(k, ab); }
  }

  run('F', function () {
    const ab0 = new ArrayBuffer(64);
    const ta0 = new Uint8Array(ab0);
    for (let k = 0; k < 20000; k++) loopF(ta0, ab0, function (i) { return i & 0xff; });

    const ab = new ArrayBuffer(64, { maxByteLength: 8192 });
    const ta = new Uint8Array(ab);
    let grewAt = -1;
    loopF(ta, ab, function (k, buf) {
      if (k === 5 && grewAt < 0) { grewAt = k; helperGrow(buf, 8192); }
      return 0x21;
    });
    const u8 = new Uint8Array(ab);
    let wrong = -1;
    for (let i = 0; i < ta.length; i++) if (u8[i] !== 0x21) { wrong = i; break; }
    print('OBS-F loop helper grow grownAt=' + grewAt + ' len=' + ta.length + ' wrongAt=' + wrong);
    expect(wrong === -1, 'F loop wrote a wrong byte at ' + wrong);
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('80-ok');
  }
})();
