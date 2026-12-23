// 59-cand-array-species.js
// Candidate probe: Array.prototype.slice and concat are reduced under the
// ArraySpeciesProtector, which is invalidated when Array.prototype.constructor is
// replaced. After that replacement the species lookup must be honoured, so the
// result must be an instance of the new constructor's species rather than a plain
// Array. If the protector is not invalidated by this path, optimized code keeps
// returning a plain array.
// One mutation path per file on purpose: the protector is per-isolate.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-59-array-species';

  class MyArr extends Array {}

  function doSlice(a) { return a.slice(); }
  function doConcat(a) { return a.concat([9]); }

  const src = [1, 2, 3];

  // Warm up with the protector valid so the optimizing tiers compile both shapes.
  for (let i = 0; i < 50000; i++) { doSlice(src); doConcat(src); }

  let bad = 0, first = '';
  if (doSlice(src).constructor !== Array) { bad++; first = ' pre-mutation slice constructor=' + doSlice(src).constructor.name; }

  // Replace Array.prototype.constructor. This must invalidate the species protector.
  const original = Object.getOwnPropertyDescriptor(Array.prototype, 'constructor');
  Object.defineProperty(Array.prototype, 'constructor', { value: MyArr, writable: true, enumerable: false, configurable: true });

  const s = doSlice(src);
  if (!(s instanceof MyArr)) { bad++; if (!first) first = ' post-mutation slice constructor=' + s.constructor.name + ' want=MyArr'; }
  if (s.length !== 3 || s[0] !== 1 || s[2] !== 3) { bad++; if (!first) first = ' slice contents=' + s.join(','); }

  const c = doConcat(src);
  if (!(c instanceof MyArr)) { bad++; if (!first) first = ' post-mutation concat constructor=' + c.constructor.name + ' want=MyArr'; }
  if (c.length !== 4 || c[3] !== 9) { bad++; if (!first) first = ' concat contents=' + c.join(','); }

  // A function compiled after the mutation must agree with the optimized one.
  function freshSlice(a) { return a.slice(); }
  for (let i = 0; i < 50000; i++) freshSlice(src);
  if (!(freshSlice(src) instanceof MyArr)) { bad++; if (!first) first = ' fresh slice constructor=' + freshSlice(src).constructor.name; }

  Object.defineProperty(Array.prototype, 'constructor', original);
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
