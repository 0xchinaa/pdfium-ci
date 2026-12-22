// 54-cand-dataview-rab.js
// Candidate probe, self-checking: DataView.prototype.byteLength and the data
// pointer must be re-read after a call that can resize the underlying resizable
// ArrayBuffer. Maglev records the byteLength and the data pointer as constant
// known properties when --track-array-buffer-views is off (see
// BuildLoadJSDataViewByteLength / BuildLoadJSDataViewDataPointer in
// src/maglev/maglev-reducer-inl.h), and unlike BuildLoadTypedArrayLength there is
// no IsRabGsabTypedArrayElementsKind check in that path. If a call between two
// reads can resize the buffer and the fold survives the call, the second read is
// stale, which for the data pointer means reading or writing memory that the
// buffer no longer owns.
// No flags: default configuration.

(function () {
  'use strict';
  const ID = 'CANDIDATE-54-dataview-rab';

  // A resizable buffer, grown between two byteLength reads inside one function.
  function twoReads(dv, rab, grow) {
    const before = dv.byteLength;
    if (grow) rab.resize(grow);
    const after = dv.byteLength;
    return [before, after];
  }

  // Same shape for the data pointer: write through the view after the resize and
  // check the byte landed inside the current backing store.
  function writeAfterResize(dv, rab, bytes) {
    const len = dv.byteLength;
    if (len < 8) return -1;
    dv.setUint8(0, 0xAA);
    return len;
  }

  let bad = 0, first = '';
  try {
    const rab = new ArrayBuffer(16, {maxByteLength: 1024});
    const dv = new DataView(rab);

    // warm up the shape without resizing so the optimizing tiers compile it
    for (let i = 0; i < 20000; i++) twoReads(dv, rab, 0);
    for (let i = 0; i < 20000; i++) writeAfterResize(dv, rab, null);

    const [before, after] = twoReads(dv, rab, 64);
    if (before !== 16) { bad++; first = ' first read=' + before + ' want=16'; }
    if (after !== 64) { bad++; if (!first) first = ' after resize read=' + after + ' want=64'; }
    if (rab.byteLength !== 64) { bad++; if (!first) first = ' rab.byteLength=' + rab.byteLength + ' want=64'; }

    // a fresh DataView over the same buffer must agree with the folded one
    const fresh = new DataView(rab);
    if (fresh.byteLength !== dv.byteLength) {
      bad++; if (!first) first = ' fresh=' + fresh.byteLength + ' folded=' + dv.byteLength;
    }

    // shrink, then read again: a stale pointer or length would show up here
    rab.resize(8);
    if (dv.byteLength !== 8) { bad++; if (!first) first = ' after shrink read=' + dv.byteLength + ' want=8'; }

    // write at the last valid byte after growing, then verify through a byte view
    rab.resize(32);
    const n = writeAfterResize(dv, rab, null);
    if (n !== 32) { bad++; if (!first) first = ' writeAfterResize len=' + n + ' want=32'; }
    const u8 = new Uint8Array(rab);
    if (u8[0] !== 0xAA) { bad++; if (!first) first = ' write landed at wrong offset u8[0]=' + u8[0]; }

    // the same read inside a loop body, where loop-effect tracking also applies
    let mismatches = 0;
    for (let i = 0; i < 100; i++) {
      const a = dv.byteLength;
      if (i === 50) rab.resize(64);
      const b = dv.byteLength;
      if (b !== rab.byteLength) mismatches++;
      if (a !== b && i !== 50) mismatches++;
    }
    if (mismatches) { bad++; if (!first) first = ' loop mismatches=' + mismatches; }
  } catch (e) {
    print(ID + ' threw:' + e.name + ':' + e.message);
    return;
  }
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
