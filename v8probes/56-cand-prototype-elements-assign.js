// 56-cand-prototype-elements-assign.js
// Candidate probe: a holey element load and a holey `in` check are folded under
// the NoElementsProtector. Adding an indexed property to Array.prototype must
// invalidate that protector and deoptimize the code that assumed holes are
// undefined. If it does not, the optimized code keeps returning undefined for an
// index the spec says now resolves through the prototype.
// This file tests the plain assignment path. Each prototype-mutation path needs its
// own process because the protector is per-isolate and one invalidation covers the
// rest of the run.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-56-prototype-elements-assign';

  function load(a, i) { return a[i]; }
  function has(a, i) { return i in a; }

  const holey = [1, , 3];   // hole at index 1

  // Warm up so the optimizing tiers compile both functions with the protector
  // still valid, and confirm the pre-mutation answer.
  let before;
  for (let i = 0; i < 50000; i++) {
    load(holey, 1);
    has(holey, 1);
  }
  before = load(holey, 1);
  const beforeHas = has(holey, 1);

  let bad = 0, first = '';
  if (before !== undefined) { bad++; first = ' pre-mutation load=' + before + ' want=undefined'; }
  if (beforeHas !== false) { bad++; if (!first) first = ' pre-mutation has=' + beforeHas + ' want=false'; }

  // Mutate the prototype. This must invalidate the protector.
  Array.prototype[1] = 42;

  const after = load(holey, 1);
  const afterHas = has(holey, 1);
  if (after !== 42) { bad++; if (!first) first = ' post-mutation load=' + after + ' want=42'; }
  if (afterHas !== true) { bad++; if (!first) first = ' post-mutation has=' + afterHas + ' want=true'; }

  // A fresh function compiled after the mutation must agree.
  function load2(a, i) { return a[i]; }
  for (let i = 0; i < 50000; i++) load2(holey, 1);
  if (load2(holey, 1) !== 42) { bad++; if (!first) first = ' fresh load=' + load2(holey, 1) + ' want=42'; }

  delete Array.prototype[1];
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
