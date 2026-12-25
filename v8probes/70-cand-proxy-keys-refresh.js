// 70-cand-proxy-keys-refresh.js
// Candidate probe: Object.keys/values/entries and for-in over a Proxy must reflect
// the trap output on every call, never a cached snapshot from a previous call or
// from the warmup. TurboFan can reduce these for ordinary objects; a Proxy should
// always take the slow path, so a disagreement here means a reduction applied where
// it should not have.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-70-proxy-keys-refresh';

  let phase = 0;
  const target = { a: 1, b: 2, c: 3 };
  const p = new Proxy(target, {
    ownKeys: function () {
      if (phase === 0) return ['a', 'b'];
      if (phase === 1) return ['b'];
      return ['a', 'b', 'c'];
    },
    // Object.entries reads the value with a normal [[Get]], so 'c' has to exist on
    // the target for the value to be 3; the ownKeys trap is what hides it in the
    // earlier phases.
    getOwnPropertyDescriptor: function (t, k) {
      return Reflect.getOwnPropertyDescriptor(t, k);
    },
    has: function (t, k) { return k in t || k === 'c'; }
  });

  function keys(o) { return Object.keys(o); }
  function values(o) { return Object.values(o); }
  function entries(o) { return Object.entries(o); }
  function countForIn(o) { let n = 0; for (const k in o) n++; return n; }

  // Warm up on a plain object so any reduction is compiled for the generic shape,
  // and on the proxy in its first phase.
  const plain = { a: 1, b: 2 };
  for (let i = 0; i < 50000; i++) { keys(plain); values(plain); entries(plain); countForIn(plain); }

  let bad = 0, first = '';
  const k0 = keys(p).join(',');
  if (k0 !== 'a,b') { bad++; first = ' phase0 keys=' + k0 + ' want=a,b'; }

  phase = 1;
  const k1 = keys(p).join(',');
  if (k1 !== 'b') { bad++; if (!first) first = ' phase1 keys=' + k1 + ' want=b'; }
  const v1 = values(p).join(',');
  if (v1 !== '2') { bad++; if (!first) first = ' phase1 values=' + v1 + ' want=2'; }

  phase = 2;
  const k2 = keys(p).join(',');
  if (k2 !== 'a,b,c') { bad++; if (!first) first = ' phase2 keys=' + k2 + ' want=a,b,c'; }
  const e2 = entries(p).map(function (e) { return e[0] + ':' + e[1]; }).join(',');
  if (e2 !== 'a:1,b:2,c:3') { bad++; if (!first) first = ' phase2 entries=' + e2; }
  const n2 = countForIn(p);
  if (n2 !== 3) { bad++; if (!first) first = ' phase2 for-in count=' + n2 + ' want=3'; }

  // A fresh function compiled after the phases must agree with the optimized one.
  function freshKeys(o) { return Object.keys(o); }
  for (let i = 0; i < 50000; i++) freshKeys(p);
  if (freshKeys(p).join(',') !== 'a,b,c') { bad++; if (!first) first = ' fresh keys=' + freshKeys(p).join(','); }

  if (bad) print(ID + ' mismatches=' + bad + first);
})();
