// 91-cand-gc-proxy-keys.js
// Candidate probe, fourth on the GC surface, closing the two shapes left open there.
// Hypotheses:
//   H1  a FinalizationRegistry whose held value is itself a WeakRef: registration,
//       unregistration and collection must not crash, and if a cleanup does arrive the
//       held WeakRef must deref safely (it may legitimately be cleared).
//   H2  a Proxy whose ownKeys and get traps allocate and collect while the engine
//       iterates its keys inside a builtin (Object.keys, spread, Object.assign,
//       JSON.stringify, for-in): the key set the traps returned must be honoured and
//       the iteration must terminate.
//   H3  a Proxy whose ownKeys returns a different key set on every call, so the engine's
//       own internal length and the array it got back disagree: it must not read past
//       what the trap returned.
//   H4  a Proxy get trap that deletes keys from the target mid-iteration.
// No flags (gc() comes from --expose-gc, which the harness always passes).

(function () {
  'use strict';
  const ID = 'CANDIDATE-91-gc-proxy-keys';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }
  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  const gc = typeof globalThis.gc === 'function' ? globalThis.gc : null;
  function collect() { if (gc) { gc(); gc(); } }
  print('OBS-gc available=' + (gc !== null));

  // H1: held value is a WeakRef.
  run('H1', function () {
    let heldDerefs = 0;
    let heldCleared = 0;
    const registry = new FinalizationRegistry(function (held) {
      // held is a WeakRef; deref must be safe whether or not the target is gone
      const d = held.deref();
      heldDerefs++;
      if (d === undefined) heldCleared++;
    });
    (function () {
      for (let i = 0; i < 6; i++) {
        let payload = { i: i, pad: new Array(300).fill(i) };
        let target = { payload: payload };
        registry.register(target, new WeakRef(payload));
        payload = null;
        target = null;
      }
      let cancelled = { pad: new Array(300).fill(-1) };
      registry.register(cancelled, new WeakRef({ pad: [] }));
      registry.unregister(cancelled);
      cancelled = null;
    })();
    collect();
    print('OBS-H1 heldDerefs=' + heldDerefs + ' heldCleared=' + heldCleared);
    expect(heldDerefs <= 6, 'H1 cleanups exceeded registrations: ' + heldDerefs);
  });

  // H2: traps that allocate and collect during key iteration.
  run('H2', function () {
    const target = { a: 1, b: 2, c: 3, d: 4 };
    let ownKeysCalls = 0, getCalls = 0;
    const proxy = new Proxy(target, {
      ownKeys: function (t) {
        ownKeysCalls++;
        new Array(5000).fill(ownKeysCalls);
        collect();
        return Reflect.ownKeys(t);
      },
      get: function (t, k, r) {
        getCalls++;
        new Array(2000).fill(0);
        collect();
        return Reflect.get(t, k, r);
      }
    });
    const keys = Object.keys(proxy);
    const spread = Object.assign({}, proxy);
    const json = JSON.stringify(proxy);
    const seen = [];
    for (const k in proxy) seen.push(k);
    print('OBS-H2 keys=' + JSON.stringify(keys) + ' ownKeysCalls=' + ownKeysCalls +
          ' getCalls=' + getCalls + ' assign=' + JSON.stringify(spread) +
          ' json=' + json + ' forin=' + JSON.stringify(seen));
    expect(JSON.stringify(keys) === '["a","b","c","d"]', 'H2 Object.keys=' + JSON.stringify(keys));
    expect(JSON.stringify(spread) === '{"a":1,"b":2,"c":3,"d":4}', 'H2 assign=' + JSON.stringify(spread));
    expect(json === '{"a":1,"b":2,"c":3,"d":4}', 'H2 json=' + json);
    expect(seen.length === 4, 'H2 for-in saw ' + seen.length + ' keys');
  });

  // H3: ownKeys returns a different set on every call.
  run('H3', function () {
    let n = 0;
    const proxy = new Proxy({}, {
      ownKeys: function () {
        n++;
        const out = [];
        for (let i = 0; i < (n % 3) + 1; i++) out.push('k' + i);
        collect();
        return out;
      },
      getOwnPropertyDescriptor: function () {
        return { value: 1, enumerable: true, configurable: true, writable: true };
      }
    });
    const a = Object.keys(proxy);
    const b = Object.keys(proxy);
    const c = Object.keys(proxy);
    print('OBS-H3 calls=' + n + ' a=' + JSON.stringify(a) + ' b=' + JSON.stringify(b) + ' c=' + JSON.stringify(c));
    expect(Array.isArray(a) && Array.isArray(b) && Array.isArray(c), 'H3 keys were not arrays');
    expect(a.length >= 1 && a.length <= 3, 'H3 first key set length=' + a.length);
  });

  // H4: a get trap that deletes keys mid-iteration.
  run('H4', function () {
    const target = { x: 1, y: 2, z: 3 };
    let deleted = 0;
    const proxy = new Proxy(target, {
      get: function (t, k, r) {
        if (k === 'x') { delete t.y; deleted++; }
        return Reflect.get(t, k, r);
      }
    });
    const out = [];
    for (const k in proxy) { out.push(k); proxy[k]; }
    print('OBS-H4 forin=' + JSON.stringify(out) + ' deleted=' + deleted +
          ' remaining=' + JSON.stringify(Object.keys(target)));
    expect(out.length <= 3, 'H4 for-in saw ' + out.length + ' keys of a 3-key target');
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('91-ok');
  }
})();
