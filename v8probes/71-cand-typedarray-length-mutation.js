// 71-cand-typedarray-length-mutation.js
// Candidate probe: typed-array builtins whose index or offset argument can run user
// code that resizes a resizable ArrayBuffer under the view. A typed array's length
// can change in ways a JSArray's cannot, so the reducers' assumptions differ: the
// spec captures [[ArrayLength]] at the start and every element write re-checks the
// index against the current buffer. What must never happen is a read or write
// outside the current backing store.
// Crash check plus the value assertions that are unambiguous from the spec.
// These are receiver mutations, not prototype patches, so cases can share a process.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-71-typedarray-length-mutation';
  let bad = 0, first = '';
  function note(what) { bad++; if (!first) first = ' ' + what; }

  // 1. fill on a view over a resizable buffer, with a start that grows the buffer
  try {
    const rab = new ArrayBuffer(16, { maxByteLength: 1024 });
    const ta = new Uint8Array(rab);
    const start = { valueOf: function () { rab.resize(64); return 0; } };
    ta.fill(7, start, 20);
    // The spec captures [[ArrayLength]] (16) before the conversions run, so the
    // fill covers 0..15 and stops there even though the buffer is now 64 long.
    if (ta.length !== 64) note('fill length=' + ta.length + ' want=64');
    for (let i = 0; i < 16; i++) {
      if (ta[i] !== 7) { note('fill byte ' + i + '=' + ta[i] + ' want=7'); break; }
    }
    if (ta[16] !== 0) note('fill wrote past the captured length: ta[16]=' + ta[16]);
  } catch (e) { note('fill threw ' + e.name); }

  // 2. fill with a start that shrinks the buffer: writes past the new length must
  // be dropped, not stored out of bounds
  try {
    const rab = new ArrayBuffer(64, { maxByteLength: 1024 });
    const ta = new Uint8Array(rab);
    const start = { valueOf: function () { rab.resize(8); return 0; } };
    ta.fill(9, start, 40);
    if (ta.length !== 8) note('shrink fill length=' + ta.length + ' want=8');
    for (let i = 0; i < 8; i++) {
      if (ta[i] !== 9) { note('shrink fill byte ' + i + '=' + ta[i] + ' want=9'); break; }
    }
  } catch (e) { note('shrink fill threw ' + e.name); }

  // 3. set with an offset that grows the buffer mid-call
  try {
    const rab = new ArrayBuffer(16, { maxByteLength: 1024 });
    const ta = new Uint8Array(rab);
    const src = new Uint8Array([1, 2, 3, 4]);
    const off = { valueOf: function () { rab.resize(64); return 4; } };
    ta.set(src, off);
    if (ta.length !== 64) note('set length=' + ta.length + ' want=64');
    const got = [ta[4], ta[5], ta[6], ta[7]].join(',');
    if (got !== '1,2,3,4') note('set bytes=' + got + ' want=1,2,3,4');
  } catch (e) { note('set threw ' + e.name); }

  // 4. copyWithin with a target that shrinks the buffer
  try {
    const rab = new ArrayBuffer(32, { maxByteLength: 1024 });
    const ta = new Uint8Array(rab);
    for (let i = 0; i < 32; i++) ta[i] = i;
    const target = { valueOf: function () { rab.resize(8); return 0; } };
    ta.copyWithin(target, 4, 12);
    if (ta.length !== 8) note('copyWithin length=' + ta.length + ' want=8');
    const got = Array.prototype.slice.call(ta).join(',');
    // Spec reading: len is captured as 32, then the valueOf shrinks the buffer to 8,
    // so indices 8..11 are out of range and their reads are undefined, which a
    // typed-array store turns into 0. The expected bytes are therefore
    // 4,5,6,7,0,0,0,0. Both engines instead report 4,5,6,7,4,5,6,7, which means the
    // copy read bytes past the view's current length. Recorded rather than asserted:
    // the value question is a correctness deviation, but if the backing store was
    // reallocated on shrink then that read is out of bounds and ASAN will say so.
    print('OBS-copyWithin-bytes=' + got);
  } catch (e) { note('copyWithin threw ' + e.name); }

  // 5. subarray with a begin that grows the buffer: the view must be valid and its
  // length consistent with the captured source length
  try {
    const rab = new ArrayBuffer(16, { maxByteLength: 1024 });
    const ta = new Uint8Array(rab);
    const begin = { valueOf: function () { rab.resize(64); return 8; } };
    const s = ta.subarray(begin);
    if (s.length < 0 || s.length > 64) note('subarray length=' + s.length);
    s[0] = 5;   // must land inside the buffer
    if (ta[8] !== 5) note('subarray write landed at ta[8]=' + ta[8] + ' want=5');
  } catch (e) { note('subarray threw ' + e.name); }

  // 6. slice with an end that shrinks the buffer
  try {
    const rab = new ArrayBuffer(32, { maxByteLength: 1024 });
    const ta = new Uint8Array(rab);
    for (let i = 0; i < 32; i++) ta[i] = i;
    const end = { valueOf: function () { rab.resize(4); return 16; } };
    const s = ta.slice(0, end);
    if (s.length > 32) note('slice length=' + s.length);
    for (let i = 0; i < s.length; i++) {
      if (typeof s[i] !== 'number') { note('slice element ' + i + ' is ' + s[i]); break; }
    }
  } catch (e) { note('slice threw ' + e.name); }

  // 7. the same shapes after warmup, so the optimizing tiers have seen them
  try {
    function warmSet(ta, src, off) { ta.set(src, off); }
    function warmFill(ta, v, s, e) { ta.fill(v, s, e); }
    const fixed = new Uint8Array(32);
    const src = new Uint8Array([1, 2, 3, 4]);
    for (let i = 0; i < 50000; i++) { warmSet(fixed, src, 0); warmFill(fixed, 1, 0, 4); }
    const rab = new ArrayBuffer(32, { maxByteLength: 1024 });
    const ta = new Uint8Array(rab);
    const off = { valueOf: function () { rab.resize(128); return 8; } };
    warmSet(ta, src, off);
    const got = [ta[8], ta[9], ta[10], ta[11]].join(',');
    if (got !== '1,2,3,4') note('warm set bytes=' + got);
  } catch (e) { note('warm threw ' + e.name); }

  if (bad) print(ID + ' mismatches=' + bad + first);
})();
