// 72-obs-copywithin-shrink.js
// Observation probe, not a pass/fail check. It isolates one behaviour:
// %TypedArray%.prototype.copyWithin where the target argument's valueOf shrinks a
// resizable ArrayBuffer under the view.
// Spec reading (ES2024 23.2.3.5): len is captured from [[ArrayLength]] before the
// conversions run; after the shrink, indices at or past the new length are out of
// range, so Get returns undefined and IntegerIndexedElementSet stores 0 for them.
// Each line prints the bytes the engine actually produced, so the same probe can be
// run on both pins and diffed.
// No flags.

(function () {
  'use strict';

  function make(n) {
    const rab = new ArrayBuffer(n, { maxByteLength: 4096 });
    const ta = new Uint8Array(rab);
    for (let i = 0; i < n; i++) ta[i] = i + 1;   // 1-based so 0 is unambiguous
    return { rab: rab, ta: ta };
  }

  // A: 32 -> 8, copy 8 elements from index 4. Source indices 8..11 end up out of
  // range; the spec expects their reads to be undefined, stored as 0.
  try {
    const s = make(32);
    const target = { valueOf: function () { s.rab.resize(8); return 0; } };
    s.ta.copyWithin(target, 4, 12);
    print('OBS-A len=' + s.ta.length + ' bytes=' + Array.prototype.slice.call(s.ta).join(','));
  } catch (e) { print('OBS-A threw=' + e.name); }

  // B: 32 -> 4, copy 6 elements from index 2. Only the first two reads are in range.
  try {
    const s = make(32);
    const target = { valueOf: function () { s.rab.resize(4); return 0; } };
    s.ta.copyWithin(target, 2, 8);
    print('OBS-B len=' + s.ta.length + ' bytes=' + Array.prototype.slice.call(s.ta).join(','));
  } catch (e) { print('OBS-B threw=' + e.name); }

  // C: the source stays inside the new length, so this one should be unremarkable:
  // 32 -> 8, copy 4 elements from index 2.
  try {
    const s = make(32);
    const target = { valueOf: function () { s.rab.resize(8); return 0; } };
    s.ta.copyWithin(target, 2, 6);
    print('OBS-C len=' + s.ta.length + ' bytes=' + Array.prototype.slice.call(s.ta).join(','));
  } catch (e) { print('OBS-C threw=' + e.name); }

  // D: control, no resize at all.
  try {
    const s = make(32);
    s.ta.copyWithin(0, 4, 12);
    print('OBS-D len=' + s.ta.length + ' bytes=' + Array.prototype.slice.call(s.ta).slice(0, 8).join(','));
  } catch (e) { print('OBS-D threw=' + e.name); }

  // E: fill does the analogous thing; the spec captures len before the conversion
  // too, so writes past the captured length must be dropped rather than stored.
  try {
    const s = make(32);
    const start = { valueOf: function () { s.rab.resize(4); return 0; } };
    s.ta.fill(9, start, 16);
    print('OBS-E len=' + s.ta.length + ' bytes=' + Array.prototype.slice.call(s.ta).join(','));
  } catch (e) { print('OBS-E threw=' + e.name); }

  // F: set with a source that is a view over the same buffer that shrinks
  try {
    const s = make(32);
    const src = new Uint8Array(s.rab, 8, 4);
    const off = { valueOf: function () { s.rab.resize(4); return 0; } };
    s.ta.set(src, off);
    print('OBS-F len=' + s.ta.length + ' bytes=' + Array.prototype.slice.call(s.ta).join(','));
  } catch (e) { print('OBS-F threw=' + e.name); }
})();
