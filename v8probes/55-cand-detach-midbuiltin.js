// 55-cand-detach-midbuiltin.js
// Crash-check probe: detach or resize a buffer from user code that runs in the
// middle of a builtin which has already cached the backing store.
// The spec lets an index or offset argument be an object, so valueOf runs after the
// builtin has validated its receiver and, in a C++ or Torque fast path, possibly
// after it took a raw pointer to the data. If the buffer is detached at that moment
// and the fast path keeps using the pointer, the read or write goes into memory the
// buffer no longer owns. That is the shape this probe attacks.
// A crash or ASAN report here is a candidate. A clean run is a negative.
// No flags.

(function () {
  'use strict';

  function case_(name, f) {
    try {
      print('DET-' + name + '=ok:' + f());
    } catch (e) {
      print('DET-' + name + '=threw:' + e.name);
    }
  }

  // ---- typed array set with an offset that detaches the destination ----
  case_('ta-set-offset-detach', function () {
    const buf = new ArrayBuffer(64);
    const dst = new Uint8Array(buf);
    const src = new Uint8Array(8).fill(7);
    const off = { valueOf: function () { buf.transfer(); return 0; } };
    dst.set(src, off);
    return 'no-throw';
  });

  // ---- typed array fill with a start that detaches ----
  case_('ta-fill-start-detach', function () {
    const buf = new ArrayBuffer(64);
    const a = new Uint8Array(buf);
    const start = { valueOf: function () { buf.transfer(); return 0; } };
    a.fill(3, start);
    return 'no-throw';
  });

  // ---- typed array subarray with a begin that detaches ----
  case_('ta-subarray-detach', function () {
    const buf = new ArrayBuffer(64);
    const a = new Uint8Array(buf);
    const begin = { valueOf: function () { buf.transfer(); return 0; } };
    const s = a.subarray(begin, 8);
    return 'len=' + s.length;
  });

  // ---- DataView accessor with an offset that detaches ----
  case_('dataview-offset-detach', function () {
    const buf = new ArrayBuffer(64);
    const dv = new DataView(buf);
    const off = { valueOf: function () { buf.transfer(); return 0; } };
    dv.setUint32(off, 0xdeadbeef, true);
    return 'no-throw';
  });

  // ---- ArrayBuffer slice with a start that detaches the source ----
  case_('ab-slice-detach', function () {
    const buf = new ArrayBuffer(64);
    const start = { valueOf: function () { buf.transfer(); return 0; } };
    const s = buf.slice(start, 8);
    return 'byteLength=' + s.byteLength;
  });

  // ---- copyWithin with a target that shrinks the array ----
  case_('copywithin-shrink', function () {
    const a = [];
    for (let i = 0; i < 2000; i++) a.push(i);
    const target = { valueOf: function () { a.length = 4; return 0; } };
    a.copyWithin(target, 1000, 1010);
    return 'len=' + a.length;
  });

  // ---- fill with a start that grows the array ----
  case_('fill-grow', function () {
    const a = [];
    for (let i = 0; i < 100; i++) a.push(i);
    const start = { valueOf: function () { a.length = 2000; return 0; } };
    a.fill(9, start, 500);
    return 'len=' + a.length;
  });

  // ---- indexOf / lastIndexOf with a fromIndex that mutates ----
  case_('indexof-mutate', function () {
    const a = [];
    for (let i = 0; i < 2000; i++) a.push(i);
    const from = { valueOf: function () { a.length = 10; return 0; } };
    return 'idx=' + a.indexOf(1500, from);
  });

  case_('lastindexof-mutate', function () {
    const a = [];
    for (let i = 0; i < 2000; i++) a.push(i);
    const from = { valueOf: function () { a.length = 10; return 2000; } };
    return 'idx=' + a.lastIndexOf(5, from);
  });

  // ---- splice with a start that detaches nothing but changes elements kind ----
  case_('splice-kindflip', function () {
    const a = [];
    for (let i = 0; i < 2000; i++) a.push(i);
    const start = { valueOf: function () { a[0] = {}; a[1] = 1.5; return 5; } };
    const removed = a.splice(start, 10);
    return 'removed=' + removed.length + ' len=' + a.length;
  });

  // ---- typed array with a length that resizes the buffer mid-set ----
  case_('ta-set-resize', function () {
    const rab = new ArrayBuffer(64, { maxByteLength: 1024 });
    const dst = new Uint8Array(rab);
    const src = new Uint8Array(8).fill(5);
    const off = { valueOf: function () { rab.resize(128); return 0; } };
    dst.set(src, off);
    return 'no-throw';
  });

  // ---- String.prototype.repeat / padStart with a count that detaches a view
  //      it never touches, just to be sure unrelated builtins are unaffected ----
  case_('string-pad-valueof', function () {
    const buf = new ArrayBuffer(8);
    const count = { valueOf: function () { buf.transfer(); return 4; } };
    return 'pad=' + 'x'.padStart(count, 'y');
  });
})();
