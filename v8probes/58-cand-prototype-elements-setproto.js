// 58-cand-prototype-elements-setproto.js
// Candidate probe: a holey element load and a holey `in` check are folded under
// the NoElementsProtector. This file tests a specific way of making an index
// resolve through the prototype chain: Object.setPrototypeOf(Array.prototype, {1: 42}), which puts an indexed property on the prototype chain one link further up.
// If the protector is not invalidated by that path, optimized code keeps returning
// undefined for an index the spec says now resolves through the prototype.
// One mutation path per file on purpose: the protector is per-isolate, so the first
// invalidation would mask every later case in the same process.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-58-prototype-elements-setproto';

  function load(a, i) { return a[i]; }
  function has(a, i) { return i in a; }

  const holey = [1, , 3];   // hole at index 1

  for (let i = 0; i < 50000; i++) {
    load(holey, 1);
    has(holey, 1);
  }

  let bad = 0, first = '';
  if (load(holey, 1) !== undefined) { bad++; first = ' pre-mutation load=' + load(holey, 1) + ' want=undefined'; }
  if (has(holey, 1) !== false) { bad++; if (!first) first = ' pre-mutation has=' + has(holey, 1) + ' want=false'; }

  Object.setPrototypeOf(Array.prototype, { 1: 42 });

  const after = load(holey, 1);
  const afterHas = has(holey, 1);
  if (after !== 42) { bad++; if (!first) first = ' post-mutation load=' + after + ' want=42'; }
  if (afterHas !== true) { bad++; if (!first) first = ' post-mutation has=' + afterHas + ' want=true'; }

  function load2(a, i) { return a[i]; }
  for (let i = 0; i < 50000; i++) load2(holey, 1);
  if (load2(holey, 1) !== 42) { bad++; if (!first) first = ' fresh load=' + load2(holey, 1) + ' want=42'; }

  Object.setPrototypeOf(Array.prototype, Object.prototype);
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
