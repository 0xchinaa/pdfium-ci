// 69-cand-map-species-ctor.js
// Candidate probe: Array.prototype.map and filter build their result through
// SpeciesConstructor, and TurboFan's reduced map creates the result with the native
// context's Array constructor (CreateArrayNoThrow(Constant(array_ctor), ...)) under
// a dependency on the ArraySpeciesProtector. Replacing Array[Symbol.species] must
// invalidate that protector and deoptimize the reduction, so the result is built by
// the new species. If it is not, optimized code keeps returning a plain Array and
// user code that the spec says must run does not run.
// This path is different from replacing Array.prototype.constructor (probe 59): the
// species lookup is C[Symbol.species] where C is Array itself.
// One mutation path per file on purpose: the protector is per-isolate.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-69-map-species-ctor';

  class MyArr extends Array {}
  let constructed = 0;
  class Counting extends Array {
    constructor(...args) { super(...args); constructed++; }
  }

  function doMap(a, f) { return a.map(f); }
  function doFilter(a, f) { return a.filter(f); }

  const src = [1, 2, 3, 4];

  // Warm up with the protector valid so the optimizing tiers compile the reductions.
  for (let i = 0; i < 50000; i++) { doMap(src, function (v) { return v * 2; }); doFilter(src, function (v) { return v % 2 === 0; }); }

  let bad = 0, first = '';
  const preMap = doMap(src, function (v) { return v * 2; });
  if (preMap instanceof MyArr) { bad++; first = ' pre-map already MyArr'; }
  if (preMap.join(',') !== '2,4,6,8') { bad++; if (!first) first = ' pre-map=' + preMap.join(','); }

  // Replace the species on the Array constructor itself.
  const original = Object.getOwnPropertyDescriptor(Array, Symbol.species);
  Object.defineProperty(Array, Symbol.species, { value: Counting, writable: true, enumerable: false, configurable: true });

  const m = doMap(src, function (v) { return v * 2; });
  if (!(m instanceof Counting)) { bad++; if (!first) first = ' post-map constructor=' + m.constructor.name + ' want=Counting'; }
  if (m.join(',') !== '2,4,6,8') { bad++; if (!first) first = ' post-map=' + m.join(','); }

  const f = doFilter(src, function (v) { return v % 2 === 0; });
  if (!(f instanceof Counting)) { bad++; if (!first) first = ' post-filter constructor=' + f.constructor.name + ' want=Counting'; }
  if (f.join(',') !== '2,4') { bad++; if (!first) first = ' post-filter=' + f.join(','); }

  // A function compiled after the change must agree with the optimized one.
  function freshMap(a, g) { return a.map(g); }
  for (let i = 0; i < 50000; i++) freshMap(src, function (v) { return v; });
  const fm = freshMap(src, function (v) { return v; });
  if (!(fm instanceof Counting)) { bad++; if (!first) first = ' fresh-map constructor=' + fm.constructor.name; }

  if (original) { Object.defineProperty(Array, Symbol.species, original); }
  else { delete Array[Symbol.species]; }
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
