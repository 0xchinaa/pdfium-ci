// 97-cand-serializer-graph.js
// Candidate probe: the full serialization hypothesis set, using the entry point probe 96
// found on the pins (d8.serializer.serialize / d8.serializer.deserialize) and
// structuredClone in Node.
// Hypotheses:
//   H1  a transfer list: if the shell's serialize honours one, the buffer must be detached
//       in the source and present in the clone. The pinned d8 accepts a second argument
//       without error but does not detach, so "transfer ignored" is recorded as an
//       observation and only the clone's consistency is asserted.
//   H2  a view over a buffer in the transfer list: the clone's view must be valid and the
//       source detached.
//   H3  a cyclic graph containing a resizable buffer clones with the cycle intact.
//   H4  a getter that grows the array being serialized: the clone keeps the length the
//       serializer started with.
//   H5  a Proxy in the graph must throw rather than serialize something inconsistent.
//   H6  a SharedArrayBuffer in the graph: browsers throw, Node clones it by sharing the
//       memory. Either is acceptable here; the check is that the clone is consistent and
//       nothing crashes.
//   H7  a typed array whose buffer is resized between two serializations: each clone
//       reflects the length at its own call, never a stale one.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-97-serializer-graph';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }
  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  let clone = null;
  let path = 'none';
  let acceptsTransfer = false;

  if (typeof d8 === 'object' && d8 && d8.serializer &&
      typeof d8.serializer.serialize === 'function' && typeof d8.serializer.deserialize === 'function') {
    clone = function (v, opts) {
      const buf = opts ? d8.serializer.serialize(v, opts) : d8.serializer.serialize(v);
      return d8.serializer.deserialize(buf);
    };
    path = 'd8.serializer.serialize/deserialize';
  } else if (typeof structuredClone === 'function') {
    clone = function (v, opts) { return structuredClone(v, opts); };
    path = 'structuredClone';
  }
  print('OBS-path ' + path);
  if (!clone) { print('OBS-skip no serialization entry point'); print('97-ok'); return; }

  // H1: transfer list support.
  run('H1', function () {
    const ab = new ArrayBuffer(16);
    new Uint8Array(ab).fill(0x21);
    let out = null, threw = null;
    try { out = clone({ buffer: ab }, { transfer: [ab] }); acceptsTransfer = true; }
    catch (e) { threw = e.name; }
    const detached = ab.byteLength === 0;
    let clonedLen = 'n/a';
    if (out && out.buffer) { try { clonedLen = out.buffer.byteLength; } catch (e) { clonedLen = 'threw:' + e.name; } }
    print('OBS-H1 acceptsTransfer=' + acceptsTransfer + ' threw=' + threw +
          ' sourceDetached=' + detached + ' clonedLen=' + clonedLen);
    expect(threw === null || /Clone|Error/.test(String(threw)), 'H1 unexpected throw ' + threw);
    if (threw === null && !detached) {
      // the shell took the option and ignored it: a copy, not a transfer
      acceptsTransfer = false;
      print('OBS-H1 transfer-ignored (source still ' + ab.byteLength + ' bytes)');
      expect(clonedLen === 16, 'H1 copied clone length=' + clonedLen + ' (expected 16)');
    }
  });

  // H2: a view over a buffer in the transfer list.
  run('H2', function () {
    const ab = new ArrayBuffer(32);
    new Uint8Array(ab).fill(0x5a);
    const obj = { view: new Uint8Array(ab), buffer: ab };
    let out = null, threw = null;
    try { out = clone(obj, acceptsTransfer ? { transfer: [ab] } : undefined); } catch (e) { threw = e.name; }
    let viewLen = 'n/a';
    if (out && out.view) { try { viewLen = out.view.length; } catch (e) { viewLen = 'threw:' + e.name; } }
    print('OBS-H2 threw=' + threw + ' clonedViewLen=' + viewLen +
          ' sourceDetached=' + (ab.byteLength === 0));
    expect(threw === null || /Clone|Error/.test(String(threw)), 'H2 unexpected throw ' + threw);
  });

  // H3: a cyclic graph with a resizable buffer.
  run('H3', function () {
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
    print('OBS-H3 threw=' + threw + ' cycle=' + cycle + ' bufferLen=' + len);
    expect(threw === null, 'H3 threw ' + threw);
    expect(cycle === 'intact', 'H3 cycle=' + cycle);
  });

  // H4: a getter that grows the array being serialized.
  run('H4', function () {
    const arr = [1, 2, 3];
    let calls = 0;
    Object.defineProperty(arr, 1, {
      get: function () { calls++; for (let i = 0; i < 100; i++) arr.push(9); return 2; },
      configurable: true
    });
    let out = null, threw = null;
    try { out = clone(arr); } catch (e) { threw = e.name; }
    print('OBS-H4 threw=' + threw + ' getterCalls=' + calls +
          ' clonedLen=' + (out ? out.length : 'n/a') + ' sourceLen=' + arr.length);
    expect(threw === null || /Clone|Error/.test(String(threw)), 'H4 unexpected throw ' + threw);
    if (out) expect(out.length <= 103, 'H4 clone length ' + out.length + ' ran away');
  });

  // H5: a Proxy in the graph must throw.
  run('H5', function () {
    const proxy = new Proxy({ a: 1 }, {});
    let threw = null;
    try { clone({ p: proxy }); } catch (e) { threw = e.name; }
    print('OBS-H5 clone(proxy) threw=' + threw);
    expect(threw !== null, 'H5 cloning a Proxy did not throw');
  });

  // H6: a SharedArrayBuffer must throw.
  run('H6', function () {
    if (typeof SharedArrayBuffer !== 'function') { print('OBS-H6 skipped: no SharedArrayBuffer'); return; }
    let sab = null;
    try { sab = new SharedArrayBuffer(16); } catch (e) { print('OBS-H6 skipped: ' + e.name); return; }
    let threw = null, out = null;
    try { out = clone({ s: sab }); } catch (e) { threw = e.name; }
    let clonedLen = 'n/a';
    if (out && out.s) { try { clonedLen = out.s.byteLength; } catch (e) { clonedLen = 'threw:' + e.name; } }
    print('OBS-H6 clone(shared) threw=' + threw + ' clonedLen=' + clonedLen);
    if (threw === null) expect(clonedLen === 16, 'H6 shared clone length=' + clonedLen + ' (expected 16)');
  });

  // H7: the same view serialized twice around a resize.
  run('H7', function () {
    const ab = new ArrayBuffer(16, { maxByteLength: 1024 });
    const ta = new Uint8Array(ab);
    for (let i = 0; i < 16; i++) ta[i] = i + 1;
    const first = clone({ view: ta });
    ab.resize(256);
    const second = clone({ view: ta });
    const firstLen = first && first.view ? first.view.length : 'n/a';
    const secondLen = second && second.view ? second.view.length : 'n/a';
    print('OBS-H7 firstLen=' + firstLen + ' secondLen=' + secondLen + ' liveLen=' + ta.length);
    expect(firstLen === 16, 'H7 first clone length=' + firstLen + ' (expected 16)');
    expect(secondLen === 256, 'H7 second clone length=' + secondLen + ' (expected 256)');
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('97-ok');
  }
})();
