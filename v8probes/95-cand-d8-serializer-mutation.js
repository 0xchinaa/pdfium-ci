// 95-cand-d8-serializer-mutation.js
// Candidate probe: the serialization surface, reachable on the pins through d8's own
// serializer (probe 94's discovery line showed d8 exposes `serializer`; probe 92 could
// only skip there because there is no structuredClone and no global serialize).
// The serializer walks the object graph and runs user code for ordinary objects, so a
// getter can detach, transfer or resize an ArrayBuffer the same graph holds after the
// serializer has recorded its length. That is where a stale byte length or a stale data
// pointer becomes an out-of-bounds read of the buffer being copied.
// Hypotheses:
//   H1  a getter that detaches a buffer the graph also holds: clone must throw or produce
//       a consistent snapshot, never read freed memory.
//   H2  a getter that shrinks a resizable buffer mid-serialization: the clone must be a
//       consistent snapshot and never longer than the buffer ever was.
//   H3  a view over a buffer in the transfer list.
//   H4  a cyclic graph containing a resizable buffer clones with the cycle intact.
//   H5  a getter that grows the array being serialized: the clone keeps the length the
//       serializer started with.
//   H6  a detached buffer on its own throws.
// The entry point is d8.serializer on the pins and structuredClone in Node; the probe
// prints which it used and what the d8 serializer object looked like, so an API change
// shows up as an observation rather than as a fake candidate.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-95-d8-serializer-mutation';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }
  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  let clone = null;
  let path = 'none';
  let supportsTransfer = false;

  if (typeof d8 === 'object' && d8 !== null && typeof d8.serializer === 'function') {
    try {
      const probeSer = new d8.serializer();
      const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(probeSer)).join(',');
      print('OBS-d8 serializer methods=' + methods +
            ' static=' + Object.getOwnPropertyNames(d8.serializer).join(','));
      if (typeof probeSer.writeValue === 'function' && typeof probeSer.releaseBuffer === 'function' &&
          typeof d8.serializer.deserialize === 'function') {
        clone = function (v, opts) {
          const s = new d8.serializer();
          if (opts) s.writeValue(v, opts); else s.writeValue(v);
          const buf = s.releaseBuffer();
          return d8.serializer.deserialize(buf);
        };
        path = 'd8.serializer';
        supportsTransfer = true;
      }
    } catch (e) {
      print('OBS-d8 serializer unusable: ' + e.name + ' ' + e.message);
    }
  }
  if (!clone && typeof structuredClone === 'function') {
    clone = function (v, opts) { return structuredClone(v, opts); };
    path = 'structuredClone';
    supportsTransfer = true;
  }
  print('OBS-path ' + path + ' transfer=' + supportsTransfer);
  if (!clone) { print('OBS-skip no serialization entry point'); print('95-ok'); return; }

  // H1: a getter detaches a buffer the graph also holds.
  run('H1', function () {
    const ab = new ArrayBuffer(64);
    new Uint8Array(ab).fill(7);
    const holder = {
      get trigger() { ab.transfer(); return 'detached-now'; },
      buffer: ab
    };
    let out = null, threw = null;
    try { out = clone(holder); } catch (e) { threw = e.name; }
    let len = 'n/a', head = 'n/a';
    if (out && out.buffer) {
      len = out.buffer.byteLength;
      try { head = Array.from(new Uint8Array(out.buffer).slice(0, 4)).join(','); }
      catch (e) { head = 'threw:' + e.name; }
    }
    print('OBS-H1 threw=' + threw + ' cloned=' + (out ? 'yes' : 'no') + ' clonedLen=' + len + ' head=' + head);
    expect(threw === null || threw === 'DataCloneError' || threw === 'Error',
           'H1 unexpected throw ' + threw);
  });

  // H2: a getter shrinks a resizable buffer mid-serialization.
  run('H2', function () {
    const ab = new ArrayBuffer(64, { maxByteLength: 4096 });
    const view = new Uint8Array(ab);
    for (let i = 0; i < 64; i++) view[i] = i + 1;
    const holder = {
      get trigger() { ab.resize(8); return 'shrunk'; },
      buffer: ab
    };
    let out = null, threw = null;
    try { out = clone(holder); } catch (e) { threw = e.name; }
    let len = 'n/a', head = 'n/a';
    if (out && out.buffer) {
      len = out.buffer.byteLength;
      try { head = Array.from(new Uint8Array(out.buffer).slice(0, 4)).join(','); }
      catch (e) { head = 'threw:' + e.name; }
    }
    print('OBS-H2 threw=' + threw + ' clonedLen=' + len + ' head=' + head);
    expect(threw === null || threw === 'DataCloneError' || threw === 'Error',
           'H2 unexpected throw ' + threw);
    if (typeof len === 'number') expect(len <= 64, 'H2 clone length ' + len + ' exceeds the original 64');
  });

  // H3: a view over a buffer in the transfer list.
  run('H3', function () {
    if (!supportsTransfer) { print('OBS-H3 skipped: no transfer list'); return; }
    const ab = new ArrayBuffer(32);
    new Uint8Array(ab).fill(0x5a);
    const obj = { view: new Uint8Array(ab), buffer: ab };
    let out = null, threw = null;
    try { out = clone(obj, { transfer: [ab] }); } catch (e) { threw = e.name; }
    let viewLen = 'n/a';
    if (out && out.view) { try { viewLen = out.view.length; } catch (e) { viewLen = 'threw:' + e.name; } }
    print('OBS-H3 threw=' + threw + ' cloned=' + (out ? 'yes' : 'no') +
          ' clonedViewLen=' + viewLen + ' sourceDetached=' + (ab.byteLength === 0));
    expect(threw === null || threw === 'DataCloneError' || threw === 'Error',
           'H3 unexpected throw ' + threw);
  });

  // H4: a cyclic graph with a resizable buffer.
  run('H4', function () {
    const ab = new ArrayBuffer(16, { maxByteLength: 256 });
    new Uint8Array(ab).fill(3);
    const a = { name: 'a', buffer: ab };
    const b = { name: 'b', peer: a };
    a.peer = b;
    let out = null, threw = null;
    try { out = clone(a); } catch (e) { threw = e.name; }
    let cycle = 'n/a', len = 'n/a';
    if (out) {
      cycle = (out.peer && out.peer.peer === out) ? 'intact' : 'broken';
      len = out.buffer ? out.buffer.byteLength : 'none';
    }
    print('OBS-H4 threw=' + threw + ' cycle=' + cycle + ' bufferLen=' + len);
    expect(threw === null, 'H4 threw ' + threw);
    expect(cycle === 'intact', 'H4 cycle=' + cycle);
  });

  // H5: a getter that grows the array being serialized.
  run('H5', function () {
    const arr = [1, 2, 3];
    let calls = 0;
    Object.defineProperty(arr, 1, {
      get: function () { calls++; for (let i = 0; i < 100; i++) arr.push(9); return 2; },
      configurable: true
    });
    let out = null, threw = null;
    try { out = clone(arr); } catch (e) { threw = e.name; }
    print('OBS-H5 threw=' + threw + ' getterCalls=' + calls +
          ' clonedLen=' + (out ? out.length : 'n/a') + ' sourceLen=' + arr.length);
    expect(threw === null || threw === 'DataCloneError' || threw === 'Error',
           'H5 unexpected throw ' + threw);
    if (out) expect(out.length <= 103, 'H5 clone length ' + out.length + ' ran away');
  });

  // H6: a detached buffer on its own.
  run('H6', function () {
    const ab = new ArrayBuffer(8);
    ab.transfer();
    let threw = null;
    try { clone(ab); } catch (e) { threw = e.name; }
    print('OBS-H6 clone(detached buffer) threw=' + threw);
    expect(threw !== null, 'H6 cloning a detached buffer did not throw');
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('95-ok');
  }
})();
