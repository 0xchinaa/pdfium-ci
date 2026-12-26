// 74-cand-typedarray-transfer-reducers.js
// Candidate probe: detaching the backing store from inside a typed-array builtin,
// using ArrayBuffer.prototype.transfer / transferToFixedLength rather than resize.
// Detach is a different path from resize: the length goes to 0 rather than changing,
// and the backing store is handed to a new buffer, so a stale pointer or a stale
// captured length is a use-after-free rather than an out-of-range read.
//
// Spec reading (ES2024 23.2.3.x): the reducers capture len = TypedArrayLength(O)
// before the first callback, and then call the callback for every index up to that
// captured len; after a detach, IntegerIndexedElementGet returns undefined for each
// remaining index, so the callback still runs and sees undefined. The invariants
// worth checking are therefore: no crash, the captured length is still honoured,
// remaining values are undefined, the result buffer has the captured length, and
// the view's own length is 0 afterwards. Also covers sort with a detaching
// comparator and set() with a source-length getter that detaches the target.
// Receiver-level mutations, not prototype patches, so cases can share a process.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-74-typedarray-transfer-reducers';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }

  function make(n) {
    const ab = new ArrayBuffer(n);
    const ta = new Uint8Array(ab);
    for (let i = 0; i < n; i++) ta[i] = i + 1;
    return { ab: ab, ta: ta };
  }

  // A. forEach whose callback detaches the buffer: the captured length is honoured,
  //    every remaining value reads as undefined, no crash.
  try {
    const m = make(16);
    let calls = 0;
    let undefinedAfterDetach = 0;
    m.ta.forEach(function (v, i) {
      calls++;
      if (i === 2) m.ab.transfer();
      if (i > 2 && v === undefined) undefinedAfterDetach++;
    });
    expect(calls === 16, 'A forEach calls=' + calls + ' (expected 16, the captured length)');
    expect(undefinedAfterDetach === 13, 'A undefined values=' + undefinedAfterDetach + ' (expected 13)');
    expect(m.ta.length === 0, 'A detached length=' + m.ta.length + ' (expected 0)');
    expect(m.ta[0] === undefined, 'A read after detach=' + m.ta[0] + ' (expected undefined)');
  } catch (e) { expect(false, 'A threw ' + e.name); }

  // B. map whose callback detaches: result keeps the captured length, the callback
  //    keeps running, and every post-detach write lands in the result.
  try {
    const m = make(16);
    let calls = 0;
    const out = m.ta.map(function (v, i) {
      calls++;
      if (i === 2) m.ab.transfer();
      return v === undefined ? 7 : v * 2;
    });
    expect(calls === 16, 'B map calls=' + calls + ' (expected 16)');
    expect(out.length === 16, 'B map result length=' + out.length + ' (expected 16)');
    expect(out[0] === 2 && out[1] === 4 && out[2] === 6, 'B map head=' + out[0] + ',' + out[1] + ',' + out[2]);
    expect(out[3] === 7 && out[15] === 7, 'B map tail=' + out[3] + ',' + out[15] + ' (expected 7,7)');
  } catch (e) { expect(false, 'B threw ' + e.name); }

  // C. the other reducers with a detaching callback: correct arity for each, no
  //    crash, and the same captured-length behaviour.
  const simple = ['filter', 'some', 'every', 'find', 'findIndex', 'findLast', 'findLastIndex', 'forEach'];
  simple.forEach(function (name) {
    if (typeof Uint8Array.prototype[name] !== 'function') return;
    try {
      const m = make(16);
      let calls = 0;
      const out = m.ta[name](function (v, i) {
        calls++;
        if (i === 2) m.ab.transfer();
        if (name === 'every') return true;
        if (name === 'some' || name === 'find' || name === 'findIndex' ||
            name === 'findLast' || name === 'findLastIndex') return false;
        return v;
      });
      expect(calls === 16, 'C ' + name + ' calls=' + calls + ' (expected 16)');
      expect(m.ta.length === 0, 'C ' + name + ' length=' + m.ta.length + ' (expected 0)');
      // filter keeps only the pre-detach truthy values: indices 0..2
      if (name === 'filter') expect(out.length === 3, 'C filter result length=' + out.length + ' (expected 3)');
      if (name === 'some') expect(out === false, 'C some result=' + out);
      if (name === 'every') expect(out === true, 'C every result=' + out);
      if (name === 'find') expect(out === undefined, 'C find result=' + out);
      if (name === 'findIndex') expect(out === -1, 'C findIndex result=' + out);
    } catch (e) { expect(false, 'C ' + name + ' threw ' + e.name); }
  });

  ['reduce', 'reduceRight'].forEach(function (name) {
    try {
      const m = make(16);
      let calls = 0;
      const out = m.ta[name](function (acc, v, i) {
        calls++;
        if (i === 2) m.ab.transferToFixedLength();
        return acc + (v === undefined ? 100 : v);
      }, 0);
      expect(calls === 16, 'C ' + name + ' calls=' + calls + ' (expected 16)');
      expect(m.ta.length === 0, 'C ' + name + ' length=' + m.ta.length + ' (expected 0)');
      // reduce walks 0..15: 1..16 summed while live, then undefined -> 100 each for
      // the indices that come after the detach (reduceRight reaches index 2 last).
      const expected = name === 'reduce' ? 6 + 1300 : 130 + 3 + 200;
      expect(out === expected, 'C ' + name + ' result=' + out + ' (expected ' + expected + ')');
    } catch (e) { expect(false, 'C ' + name + ' threw ' + e.name); }
  });

  // D. sort with a comparator that detaches the buffer on its first call.
  try {
    const m = make(16);
    let calls = 0;
    m.ta.sort(function (a, b) {
      calls++;
      if (calls === 1) m.ab.transfer();
      return a - b;
    });
    expect(m.ta.length === 0, 'D sort length=' + m.ta.length + ' (expected 0)');
  } catch (e) { expect(false, 'D threw ' + e.name); }

  // E. set() where the source's length getter detaches the destination buffer.
  //    The target's length is 0 by the time the range check runs, so the spec
  //    requires a RangeError. The memory-safety invariant is narrower and firmer:
  //    nothing may be written into the transferred backing store, which now belongs
  //    to the new buffer, and nothing may touch the detached view.
  try {
    const m = make(16);
    m.ta.fill(0x11); // so a written 9 cannot be confused with the pattern byte at index 8
    const src = {};
    let nb = null;
    let reads = 0;
    Object.defineProperty(src, 'length', {
      get: function () { nb = m.ab.transfer(); return 4; }
    });
    for (let i = 0; i < 4; i++) {
      Object.defineProperty(src, i, { get: function () { reads++; return 9; } });
    }
    let threw = null;
    try { m.ta.set(src, 0); } catch (e) { threw = e.name; }
    const bytes = new Uint8Array(nb);
    let leaked = -1;
    for (let i = 0; i < bytes.length; i++) if (bytes[i] === 9) { leaked = i; break; }
    expect(leaked === -1, 'E write reached the transferred store at ' + leaked);
    expect(m.ta.length === 0, 'E set length=' + m.ta.length + ' (expected 0)');
    print('OBS-E set threw=' + threw + ' reads=' + reads + ' wroteIntoTransferredStore=' + (leaked !== -1));
  } catch (e) { expect(false, 'E outer threw ' + e.name); }

  // F. a DataView on a transferred-away buffer must throw, not read freed memory.
  try {
    const m = make(8);
    const dv = new DataView(m.ab);
    m.ab.transfer();
    let threw = false;
    try { dv.getUint8(0); } catch (e) { threw = true; }
    expect(threw, 'F DataView on detached buffer did not throw');
  } catch (e) { expect(false, 'F threw ' + e.name); }

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('74-ok');
  }
})();
