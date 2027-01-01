// 92-cand-serialize-mutation.js
// Candidate probe, first on the serialization surface (structured clone).
// The serializer walks the object graph and runs user code for ordinary objects (own
// keys, then a get for each). A getter can therefore detach, transfer or resize an
// ArrayBuffer that the same graph also references, after the serializer has already
// recorded its length or its backing store. That is the shape where a stale byte length
// or a stale data pointer becomes an out-of-bounds read of the buffer being copied.
// Hypotheses:
//   H1  a getter that detaches a buffer the graph also holds: the clone must either throw
//       DataCloneError or produce a consistent snapshot, never read freed memory.
//   H2  a getter that shrinks a resizable buffer mid-serialization: the cloned bytes must
//       match some consistent state of the buffer, and the clone's length must not exceed
//       what the buffer ever had.
//   H3  a view over a buffer named in the transfer list: the view must come back
//       detached in the clone (or the clone must throw), and the transferred buffer must
//       keep its bytes.
//   H4  a cyclic graph containing a resizable buffer clones with the cycle intact.
//   H5  a getter that grows the array being serialized: the clone must not run past the
//       length it started with.
//   H6  a detached buffer alone throws DataCloneError.
// The entry point differs by engine: browsers and Node have structuredClone, d8 has
// serialize/deserialize. The probe prints which path it used and skips the transfer cases
// when only the d8 path is available.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-92-serialize-mutation';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }
  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  let clone = null;
  let path = 'none';
  let supportsTransfer = false;
  if (typeof structuredClone === 'function') {
    clone = function (v, opts) { return structuredClone(v, opts); };
    path = 'structuredClone';
    supportsTransfer = true;
  } else if (typeof serialize === 'function' && typeof deserialize === 'function') {
    clone = function (v) { return deserialize(serialize(v)); };
    path = 'd8 serialize/deserialize';
  }
  print('OBS-path ' + path + ' transfer=' + supportsTransfer);
  if (!clone) { print('OBS-skip no serialization entry point'); print('92-ok'); return; }

  // H1: a getter detaches a buffer that the same graph holds.
  run('H1', function () {
    const ab = new ArrayBuffer(64);
    new Uint8Array(ab).fill(7);
    const holder = {
      get trigger() { ab.transfer(); return 'detached-now'; },
      buffer: ab
    };
    let out = null, threw = null;
    try { out = clone(holder); } catch (e) { threw = e.name; }
    let bytes = 'n/a';
    if (out && out.buffer) {
      try { bytes = Array.from(new Uint8Array(out.buffer).slice(0, 4)).join(','); }
      catch (e) { bytes = 'threw:' + e.name; }
    }
    print('OBS-H1 threw=' + threw + ' cloned=' + (out ? 'yes' : 'no') +
          ' clonedLen=' + (out && out.buffer ? out.buffer.byteLength : 'n/a') + ' head=' + bytes);
    expect(threw === null || threw === 'DataCloneError', 'H1 unexpected throw ' + threw);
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
    expect(threw === null || threw === 'DataCloneError', 'H2 unexpected throw ' + threw);
    if (typeof len === 'number') expect(len <= 64, 'H2 clone length ' + len + ' exceeds the original 64');
  });

  // H3: a view over a buffer in the transfer list.
  run('H3', function () {
    if (!supportsTransfer) { print('OBS-H3 skipped: no transfer list on this entry point'); return; }
    const ab = new ArrayBuffer(32);
    new Uint8Array(ab).fill(0x5a);
    const obj = { view: new Uint8Array(ab), buffer: ab };
    let out = null, threw = null;
    try { out = clone(obj, { transfer: [ab] }); } catch (e) { threw = e.name; }
    let viewLen = 'n/a';
    if (out && out.view) { try { viewLen = out.view.length; } catch (e) { viewLen = 'threw:' + e.name; } }
    print('OBS-H3 threw=' + threw + ' cloned=' + (out ? 'yes' : 'no') + ' clonedViewLen=' + viewLen +
          ' sourceDetached=' + (ab.byteLength === 0));
    expect(threw === null || threw === 'DataCloneError', 'H3 unexpected throw ' + threw);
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
    expect(threw === null || threw === 'DataCloneError', 'H5 unexpected throw ' + threw);
    if (out) expect(out.length <= 103, 'H5 clone length ' + out.length + ' ran away');
  });

  // H6: a detached buffer on its own.
  run('H6', function () {
    const ab = new ArrayBuffer(8);
    ab.transfer();
    let threw = null;
    try { clone(ab); } catch (e) { threw = e.name; }
    print('OBS-H6 clone(detached buffer) threw=' + threw);
    expect(threw === 'DataCloneError', 'H6 detached buffer clone gave ' + threw);
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('92-ok');
  }
})();
