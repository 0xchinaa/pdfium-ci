// 75-cand-typedarray-change-by-copy.js
// Candidate probe: the change-array-by-copy methods on typed arrays (with, toSorted,
// toSpliced, toReversed) where argument conversion or a comparator detaches or
// resizes the resizable ArrayBuffer under the receiver.
// Shape under test: the builtin captures the receiver's length, then runs user code
// (valueOf on index/start, or the sort comparator), then allocates a result of the
// captured length and reads the receiver element by element. If the read is not
// re-checked against the current backing store after the user code, the copy is out
// of bounds; on a detach the store belongs to a new buffer, so a stale pointer is a
// use-after-free rather than a wrong value.
// The assertions here are the memory-safety invariants only: no crash, the receiver
// ends detached or at its new length, a produced result keeps the captured length,
// and no write reaches the transferred store. The argument-conversion outcomes
// (RangeError vs TypeError vs a result) are printed as OBS lines so the two pins can
// be diffed instead of being assumed equal to this engine's behaviour.
// Receiver-level mutations, not prototype patches, so cases can share a process.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-75-typedarray-change-by-copy';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }

  function make(n) {
    const ab = new ArrayBuffer(n);
    const ta = new Uint8Array(ab);
    for (let i = 0; i < n; i++) ta[i] = i + 1;
    return { ab: ab, ta: ta };
  }

  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  // A. with(): index valueOf detaches the buffer.
  run('A', function () {
    const m = make(16);
    let out, threw = null;
    try {
      out = m.ta.with({ valueOf: function () { m.ab.transfer(); return 3; } }, 99);
    } catch (e) { threw = e.name; }
    expect(m.ta.length === 0, 'A view length=' + m.ta.length + ' (expected 0)');
    if (out) {
      expect(out.length === 16, 'A with length=' + out.length + ' (expected 16)');
      expect(out[0] === 0 && out[15] === 0, 'A with post-detach bytes=' + out[0] + ',' + out[15] + ' (expected 0,0)');
    }
    print('OBS-A with(index) threw=' + threw + ' produced=' + (out ? 'len' + out.length : 'no'));
  });

  // B. with(): value valueOf detaches the buffer.
  run('B', function () {
    const m = make(16);
    let out, threw = null;
    try {
      out = m.ta.with(3, { valueOf: function () { m.ab.transfer(); return 42; } });
    } catch (e) { threw = e.name; }
    expect(m.ta.length === 0, 'B view length=' + m.ta.length + ' (expected 0)');
    if (out) {
      expect(out.length === 16, 'B with length=' + out.length + ' (expected 16)');
      expect(out[3] === 42, 'B with index byte=' + out[3] + ' (expected 42)');
      expect(out[0] === 0 && out[15] === 0, 'B with post-detach bytes=' + out[0] + ',' + out[15] + ' (expected 0,0)');
    }
    print('OBS-B with(value) threw=' + threw + ' produced=' + (out ? 'len' + out.length : 'no'));
  });

  // C. with(): the index valueOf shrinks the resizable buffer instead of detaching.
  run('C', function () {
    const ab = new ArrayBuffer(16, { maxByteLength: 64 });
    const ta = new Uint8Array(ab);
    for (let i = 0; i < 16; i++) ta[i] = i + 1;
    let out, threw = null;
    try {
      out = ta.with({ valueOf: function () { ab.resize(4); return 2; } }, 77);
    } catch (e) { threw = e.name; }
    if (out) {
      expect(out.length === 16, 'C with length=' + out.length + ' (expected 16)');
      // index 2 is the written value, index 3 is still a valid index of the shrunk
      // buffer, indices 4..15 are out of range and must read as 0
      expect(out[2] === 77, 'C with index byte=' + out[2] + ' (expected 77)');
      expect(out[3] === 4, 'C with byte 3=' + out[3] + ' (expected 4)');
      expect(out[4] === 0 && out[15] === 0, 'C with post-shrink bytes=' + out[4] + ',' + out[15] + ' (expected 0,0)');
    }
    print('OBS-C with(shrink) threw=' + threw + ' produced=' + (out ? 'len' + out.length : 'no'));
  });

  // D. toSorted(): comparator detaches the buffer.
  run('D', function () {
    const m = make(16);
    let calls = 0, out, threw = null;
    try {
      out = m.ta.toSorted(function (a, b) {
        calls++;
        if (calls === 1) m.ab.transfer();
        return a - b;
      });
    } catch (e) { threw = e.name; }
    expect(m.ta.length === 0, 'D view length=' + m.ta.length + ' (expected 0)');
    if (out) expect(out.length === 16, 'D toSorted length=' + out.length + ' (expected 16)');
    print('OBS-D toSorted(detach) threw=' + threw + ' calls=' + calls + ' produced=' + (out ? 'len' + out.length : 'no'));
  });

  // E. toSorted(): comparator shrinks the resizable buffer.
  run('E', function () {
    const ab = new ArrayBuffer(16, { maxByteLength: 64 });
    const ta = new Uint8Array(ab);
    for (let i = 0; i < 16; i++) ta[i] = 17 - i;
    let calls = 0, out, threw = null;
    try {
      out = ta.toSorted(function (a, b) {
        calls++;
        if (calls === 1) ab.resize(4);
        return a - b;
      });
    } catch (e) { threw = e.name; }
    if (out) expect(out.length === 16, 'E toSorted length=' + out.length + ' (expected 16)');
    print('OBS-E toSorted(shrink) threw=' + threw + ' calls=' + calls + ' produced=' + (out ? 'len' + out.length : 'no'));
  });

  // F. TypedArray.prototype.toSpliced does not exist (the typed-array
  //    change-by-copy set is with, toReversed, toSorted), so the splice-shaped case
  //    belongs to Array.prototype. Start valueOf shortens the receiver mid-call.
  run('F', function () {
    const arr = [1, 2, 3, 4, 5];
    const out = arr.toSpliced({ valueOf: function () { arr.length = 2; return 1; } }, 2, 9);
    expect(Array.isArray(out), 'F array toSpliced is not an Array');
    expect(out[0] === 1, 'F array toSpliced out[0]=' + out[0]);
    print('OBS-F array toSpliced out=' + JSON.stringify(out) + ' receiverLength=' + arr.length);
  });

  // G. Array.prototype.toSorted with a comparator that shortens the receiver.
  run('G', function () {
    const arr = [5, 4, 3, 2, 1];
    let calls = 0;
    const out = arr.toSorted(function (a, b) {
      calls++;
      if (calls === 1) arr.length = 1;
      return a - b;
    });
    expect(Array.isArray(out), 'G array toSorted is not an Array');
    print('OBS-G array toSorted out=' + JSON.stringify(out) + ' calls=' + calls);
  });

  // H. toReversed(): no user code, just the plain path.
  run('H', function () {
    const ab = new ArrayBuffer(16, { maxByteLength: 64 });
    const ta = new Uint8Array(ab);
    for (let i = 0; i < 16; i++) ta[i] = i + 1;
    const out = ta.toReversed();
    expect(out.length === 16 && out[0] === 16 && out[15] === 1, 'H toReversed=' + out[0] + ',' + out[15]);
  });

  // I. Array.prototype.with on an ordinary array whose getter shortens the receiver.
  run('I', function () {
    const arr = [1, 2, 3, 4];
    Object.defineProperty(arr, 1, { get: function () { arr.length = 1; return 2; }, configurable: true });
    const out = arr.with(0, 9);
    expect(Array.isArray(out), 'I array with is not an Array');
    expect(out[0] === 9, 'I array with out[0]=' + out[0] + ' (expected 9)');
    print('OBS-I array with out=' + JSON.stringify(out));
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('75-ok');
  }
})();
