// 73-obs-rab-grow-zeroing.js
// Observation probe: does growing a resizable ArrayBuffer expose zeroed bytes?
// ES2024 25.1.5.4 (ArrayBuffer.prototype.resize) says the newly exposed bytes are
// set to 0. This matters for the copyWithin observation in probe 72: if the tail
// bytes of a grown buffer can hold stale non-zero data, then a read past the view's
// current length discloses data the program thought was gone, which turns a
// correctness deviation into an information-disclosure question.
// Prints OBS lines with the first non-zero offset (or allzero) rather than asserting,
// so the same probe can be run on both pins and diffed.
// No flags.

(function () {
  'use strict';

  function firstNonZero(u8, from) {
    for (let i = from; i < u8.length; i++) {
      if (u8[i] !== 0) return i + ':' + u8[i];
    }
    return 'allzero';
  }

  // A. a fresh buffer grown for the first time
  try {
    const rab = new ArrayBuffer(16, { maxByteLength: 1024 });
    rab.resize(1024);
    print('OBS-A fresh-grow len=' + rab.byteLength + ' firstNonZero=' + firstNonZero(new Uint8Array(rab), 0));
  } catch (e) { print('OBS-A threw=' + e.name); }

  // B. write a pattern over the whole max area, shrink, grow again
  try {
    const rab = new ArrayBuffer(16, { maxByteLength: 1024 });
    rab.resize(1024);
    const u8 = new Uint8Array(rab);
    u8.fill(0xAA);
    rab.resize(16);
    rab.resize(1024);
    const after = new Uint8Array(rab);
    print('OBS-B grow-after-shrink firstNonZeroInTail=' + firstNonZero(after, 16) +
          ' tail=' + after[16] + ',' + after[17] + ',' + after[1023]);
  } catch (e) { print('OBS-B threw=' + e.name); }

  // C. grow to a different size than before
  try {
    const rab = new ArrayBuffer(16, { maxByteLength: 1024 });
    rab.resize(512);
    new Uint8Array(rab).fill(0xBB);
    rab.resize(16);
    rab.resize(600);
    const after = new Uint8Array(rab);
    print('OBS-C grow-to-new-size firstNonZeroInTail=' + firstNonZero(after, 16) +
          ' tail=' + after[16] + ',' + after[599]);
  } catch (e) { print('OBS-C threw=' + e.name); }

  // D. the copyWithin shape from probe 72, after a write/shrink/grow cycle
  try {
    const rab = new ArrayBuffer(32, { maxByteLength: 1024 });
    rab.resize(1024);
    new Uint8Array(rab).fill(0xCC);
    rab.resize(32);
    const ta = new Uint8Array(rab);
    for (let i = 0; i < 32; i++) ta[i] = i + 1;
    const target = { valueOf: function () { rab.resize(8); return 0; } };
    ta.copyWithin(target, 4, 12);
    print('OBS-D copywithin-after-cycle len=' + ta.length + ' bytes=' + Array.prototype.slice.call(ta).join(','));
  } catch (e) { print('OBS-D threw=' + e.name); }

  // E. read the tail through a DataView as well, in case only the typed-array path
  //    is affected
  try {
    const rab = new ArrayBuffer(8, { maxByteLength: 256 });
    rab.resize(256);
    new Uint8Array(rab).fill(0xDD);
    rab.resize(8);
    rab.resize(256);
    const dv = new DataView(rab);
    print('OBS-E dataview tail=' + dv.getUint8(8) + ',' + dv.getUint8(255) + ' float=' + dv.getFloat64(8));
  } catch (e) { print('OBS-E threw=' + e.name); }

  // F. the same with a view that existed across the shrink (the view's length must
  //    follow the buffer, and its bytes past the new length must be the zeroed tail)
  try {
    const rab = new ArrayBuffer(16, { maxByteLength: 256 });
    rab.resize(256);
    new Uint8Array(rab).fill(0xEE);
    rab.resize(16);
    const view = new Uint8Array(rab);
    rab.resize(256);
    print('OBS-F existing-view len=' + view.length + ' tail=' + view[16] + ',' + view[255]);
  } catch (e) { print('OBS-F threw=' + e.name); }
})();
