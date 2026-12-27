// 79-cand-grow-realloc-midbuiltin.js
// Candidate probe: growing, not shrinking. Every earlier probe in this line moved a
// buffer the wrong way (shrink, detach); a grow is the direction that forces the
// backing store to be reallocated, so a pointer or length captured before the user
// code ran points into freed memory rather than merely past a shorter end. That is
// the shape ASAN is for.
// Shapes: typed-array set/copyWithin/sort with a source getter, an index conversion or
// a comparator that resizes a resizable buffer upward; a length-tracking subarray view
// created before the grow; ArrayBuffer.prototype.slice across a grow between its two
// argument conversions; a DataView accessor whose offset conversion grows the buffer;
// and Array.prototype.sort whose comparator pushes the array into new capacity.
// The assertions are the memory-safety invariants: no crash, and the values written are
// exactly the values the source provided. Behaviour that is merely different from the
// spec (which exception, which count) is printed as OBS lines.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-79-grow-realloc-midbuiltin';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }

  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  function rab(n, max) {
    const ab = new ArrayBuffer(n, { maxByteLength: max });
    const ta = new Uint8Array(ab);
    for (let i = 0; i < n; i++) ta[i] = (i + 1) & 0xff;
    return { ab: ab, ta: ta };
  }

  // A. set() where the source-length getter grows the target buffer to its maximum.
  //    The target length changes under the call; every byte written must be one the
  //    source provided, and nothing may be written past the buffer's new end.
  run('A', function () {
    const m = rab(16, 1 << 20);
    const src = {};
    let grew = false;
    Object.defineProperty(src, 'length', {
      get: function () { m.ab.resize(1 << 20); grew = true; return 8; }
    });
    for (let i = 0; i < 8; i++) {
      Object.defineProperty(src, i, { get: (function (k) { return function () { return 0x40 + k; }; })(i) });
    }
    let threw = null;
    try { m.ta.set(src, 0); } catch (e) { threw = e.name; }
    const u8 = new Uint8Array(m.ab);
    const bad = [];
    for (let i = 0; i < 8; i++) if (u8[i] !== 0x40 + i) bad.push(i + ':' + u8[i]);
    expect(bad.length === 0, 'A set bytes wrong at ' + bad.join(','));
    print('OBS-A set across grow grew=' + grew + ' threw=' + threw + ' len=' + m.ta.length + ' head=' + u8[0] + ',' + u8[7]);
  });

  // B. copyWithin where the target conversion grows the buffer.
  run('B', function () {
    const m = rab(16, 1 << 20);
    let threw = null;
    try {
      m.ta.copyWithin({ valueOf: function () { m.ab.resize(1 << 20); return 8; } }, 0, 4);
    } catch (e) { threw = e.name; }
    const u8 = new Uint8Array(m.ab);
    print('OBS-B copyWithin across grow threw=' + threw + ' len=' + m.ta.length +
          ' src0=' + u8[0] + ' dst8=' + u8[8] + ' dst11=' + u8[11] + ' dst12=' + u8[12]);
  });

  // C. sort with a comparator that grows the buffer on every call.
  run('C', function () {
    const m = rab(16, 1 << 20);
    let calls = 0;
    let threw = null;
    try {
      m.ta.sort(function (a, b) {
        calls++;
        if (calls <= 2) m.ab.resize(1 << 20);
        return a - b;
      });
    } catch (e) { threw = e.name; }
    print('OBS-C sort across grow calls=' + calls + ' threw=' + threw + ' len=' + m.ta.length);
    // whatever the engine did, the live prefix must still be a permutation of the input
    const u8 = new Uint8Array(m.ab);
    let sum = 0;
    for (let i = 0; i < 16; i++) sum += u8[i];
    expect(sum === 136, 'C sort lost or duplicated elements, sum=' + sum + ' (expected 136)');
  });

  // D. a length-tracking subarray view created before the grow must track the new
  //    length, and reads through it must stay inside the new store.
  run('D', function () {
    const m = rab(16, 4096);
    const view = m.ta.subarray(8);          // length-tracking: 8 now, 4088 after the grow
    const before = view.length;
    m.ab.resize(4096);
    const after = view.length;
    view[0] = 0x5a;
    view[view.length - 1] = 0x5b;
    const u8 = new Uint8Array(m.ab);
    expect(u8[8] === 0x5a, 'D write through tracked view at 8=' + u8[8]);
    expect(u8[4095] === 0x5b, 'D write through tracked view at 4095=' + u8[4095]);
    print('OBS-D subarray tracking before=' + before + ' after=' + after);
  });

  // E. ArrayBuffer.prototype.slice with a start getter that grows the buffer, and an
  //    end getter that grows it again.
  run('E', function () {
    const m = rab(16, 1 << 20);
    let threw = null, out = null;
    try {
      out = m.ab.slice({ valueOf: function () { m.ab.resize(1024); return 0; } },
                       { valueOf: function () { m.ab.resize(2048); return 64; } });
    } catch (e) { threw = e.name; }
    print('OBS-E slice across grow threw=' + threw + ' out=' + (out ? out.byteLength : 'none'));
    if (out) {
      const u8 = new Uint8Array(out);
      expect(u8[0] === 1, 'E slice first byte=' + u8[0] + ' (expected 1)');
    }
  });

  // F. DataView accessor whose byteOffset conversion grows the buffer (realloc).
  run('F', function () {
    const m = rab(16, 1 << 20);
    const dv = new DataView(m.ab);
    let threw = null, v = null;
    try {
      v = dv.getUint8({ valueOf: function () { m.ab.resize(1 << 20); return 3; } });
    } catch (e) { threw = e.name; }
    print('OBS-F dataview across grow threw=' + threw + ' value=' + v);
    expect(threw !== null || v === 4, 'F dataview value=' + v + ' (expected 4)');
  });

  // G. Array.prototype.sort whose comparator pushes the array into new capacity.
  run('G', function () {
    const a = [];
    for (let i = 0; i < 32; i++) a.push(32 - i);
    let calls = 0;
    a.sort(function (x, y) {
      calls++;
      if (calls === 1) { for (let k = 0; k < 4096; k++) a.push(k); }
      return x - y;
    });
    expect(a.length === 32 + 4096, 'G length=' + a.length);
    print('OBS-G sort grow calls=' + calls + ' len=' + a.length + ' first=' + a[0] + ' last=' + a[31]);
    // the original 32 elements must still be a permutation of 1..32
    let sum = 0;
    for (let i = 0; i < 32; i++) sum += a[i];
    expect(sum === 528, 'G sort lost elements, sum=' + sum + ' (expected 528)');
  });

  // H. fill with a value whose valueOf grows the buffer.
  run('H', function () {
    const m = rab(16, 1 << 20);
    let threw = null;
    try {
      m.ta.fill({ valueOf: function () { m.ab.resize(1 << 20); return 0x77; } }, 4, 12);
    } catch (e) { threw = e.name; }
    const u8 = new Uint8Array(m.ab);
    print('OBS-H fill across grow threw=' + threw + ' len=' + m.ta.length +
          ' b4=' + u8[4] + ' b11=' + u8[11] + ' b12=' + u8[12]);
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('79-ok');
  }
})();
