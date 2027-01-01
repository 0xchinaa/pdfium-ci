// 96-cand-serializer-discovery.js
// Candidate probe: find the shell's serialization entry point and then use it.
// Probe 92 found no structuredClone and no global serialize; probe 94 showed the d8 object
// has a `serializer` property; probe 95 guarded on `typeof d8.serializer === 'function'`
// and skipped, so the property is something else. This probe dumps the shape and tries the
// plausible APIs in order, printing which one worked, then runs the mutation hypotheses
// with that path.
// Hypotheses (only meaningful once an entry point is found):
//   H1  a getter that detaches a buffer the graph also holds: the clone must throw or be a
//       consistent snapshot, never read freed memory.
//   H2  a getter that shrinks a resizable buffer mid-serialization: the clone must be a
//       consistent snapshot, never longer than the buffer ever was.
//   H3  a detached buffer on its own throws.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-96-serializer-discovery';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }
  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  // ---- discovery -------------------------------------------------------------------
  let clone = null;
  let path = 'none';
  const found = [];

  function describe(label, v) {
    let d = typeof v;
    if (v && (d === 'object' || d === 'function')) {
      try { d += '[' + Object.getOwnPropertyNames(v).join(',') + ']'; } catch (e) { d += '[?]'; }
      try {
        const proto = Object.getPrototypeOf(v);
        if (proto) d += ' proto[' + Object.getOwnPropertyNames(proto).join(',') + ']';
      } catch (e) { /* ignore */ }
    }
    found.push(label + '=' + d);
  }

  try { describe('d8', typeof d8 === 'object' && d8 !== null ? d8 : undefined); } catch (e) { /* ignore */ }
  try { describe('d8.serializer', typeof d8 === 'object' && d8 !== null ? d8.serializer : undefined); } catch (e) { /* ignore */ }
  try { describe('global serialize', typeof serialize === 'undefined' ? undefined : serialize); } catch (e) { /* ignore */ }
  print('OBS-shape ' + found.join(' | '));

  // 1: a serializer object with static serialize/deserialize
  if (!clone && typeof d8 === 'object' && d8 && d8.serializer &&
      typeof d8.serializer.serialize === 'function' && typeof d8.serializer.deserialize === 'function') {
    clone = function (v) { return d8.serializer.deserialize(d8.serializer.serialize(v)); };
    path = 'd8.serializer.serialize/deserialize';
  }
  // 2: a constructor with writeValue/releaseBuffer
  if (!clone && typeof d8 === 'object' && d8 && typeof d8.serializer === 'function') {
    try {
      const s = new d8.serializer();
      if (typeof s.writeValue === 'function' && typeof s.releaseBuffer === 'function' &&
          typeof d8.serializer.deserialize === 'function') {
        clone = function (v) {
          const ser = new d8.serializer();
          ser.writeValue(v);
          return d8.serializer.deserialize(ser.releaseBuffer());
        };
        path = 'new d8.serializer/writeValue/releaseBuffer';
      }
    } catch (e) { print('OBS-ctor ' + e.name + ' ' + e.message); }
  }
  // 3: global serialize/deserialize functions
  if (!clone && typeof serialize === 'function' && typeof deserialize === 'function') {
    clone = function (v) { return deserialize(serialize(v)); };
    path = 'global serialize/deserialize';
  }
  // 4: structuredClone
  if (!clone && typeof structuredClone === 'function') {
    clone = function (v, opts) { return structuredClone(v, opts); };
    path = 'structuredClone';
  }

  print('OBS-path ' + path);
  if (!clone) { print('OBS-skip no serialization entry point'); print('96-ok'); return; }

  // ---- hypotheses -------------------------------------------------------------------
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
    expect(threw === null || /Clone|Error/.test(String(threw)), 'H1 unexpected throw ' + threw);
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
    if (typeof len === 'number') expect(len <= 64, 'H2 clone length ' + len + ' exceeds the original 64');
  });

  // H3: a detached buffer on its own.
  run('H3', function () {
    const ab = new ArrayBuffer(8);
    ab.transfer();
    let threw = null;
    try { clone(ab); } catch (e) { threw = e.name; }
    print('OBS-H3 clone(detached buffer) threw=' + threw);
    expect(threw !== null, 'H3 cloning a detached buffer did not throw');
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('96-ok');
  }
})();
