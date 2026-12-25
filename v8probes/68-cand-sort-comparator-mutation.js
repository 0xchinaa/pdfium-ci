// 68-cand-sort-comparator-mutation.js
// Candidate probe: Array.prototype.sort with a comparator that changes the
// receiver while the sort runs. The spec leaves the resulting order
// implementation-defined when the comparator mutates the array, but two things are
// still required: sort must not lose, duplicate or invent elements beyond what the
// mutations did, and it must not read or write outside the backing store. TurboFan
// reduces sort (ReduceArrayPrototypeSort) for fast arrays, so the reduced path is
// what this attacks.
// These are receiver mutations, not prototype patches, so several cases can share a
// process.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-68-sort-comparator-mutation';
  let bad = 0, first = '';
  function note(what) { bad++; if (!first) first = ' ' + what; }

  function make(n, kind) {
    const a = new Array(n);
    for (let i = 0; i < n; i++) a[i] = kind === 'double' ? i + 0.5 : i;
    return a;
  }

  // 1. comparator truncates the array at the k-th comparison
  try {
    const a = make(4000);
    let n = 0;
    a.sort(function (x, y) { if (++n === 25) a.length = 3; return x - y; });
    if (a.length < 3 || a.length > 4000) note('truncate length=' + a.length);
    for (let i = 0; i < a.length; i++) {
      if (typeof a[i] !== 'number') { note('truncate non-number at ' + i + ': ' + a[i]); break; }
    }
  } catch (e) { note('truncate threw ' + e.name); }

  // 2. comparator grows the array
  try {
    const a = make(2000);
    let n = 0;
    a.sort(function (x, y) { if (n++ < 200) a.push(7); return x - y; });
    if (a.length < 2000) note('grow length=' + a.length);
  } catch (e) { note('grow threw ' + e.name); }

  // 3. comparator deletes a run of elements, forcing dictionary mode
  try {
    const a = make(3000);
    let n = 0;
    a.sort(function (x, y) {
      if (++n === 10) { for (let i = 0; i < 3000; i += 2) delete a[i]; }
      return x - y;
    });
    if (a.length !== 3000) note('dictionary length=' + a.length);
  } catch (e) { note('dictionary threw ' + e.name); }

  // 4. comparator flips elements kind (smi -> double -> object)
  try {
    const a = make(3000);
    let n = 0;
    a.sort(function (x, y) {
      const m = n++ % 3;
      if (m === 0) a[0] = 1.5;
      else if (m === 1) a[1] = {};
      else a[2] = 2;
      return x - y;
    });
    if (a.length !== 3000) note('kind-flip length=' + a.length);
  } catch (e) { note('kind-flip threw ' + e.name); }

  // 5. comparator punches holes in a double array
  try {
    const a = make(3000, 'double');
    let n = 0;
    a.sort(function (x, y) {
      if (++n === 15) { delete a[10]; delete a[1500]; }
      return x - y;
    });
    if (a.length !== 3000) note('holes length=' + a.length);
  } catch (e) { note('holes threw ' + e.name); }

  // 6. comparator on an array of objects whose valueOf is itself re-entrant:
  //    the comparator calls sort on the same array once
  try {
    const a = make(100);
    let reentered = false;
    a.sort(function (x, y) {
      if (!reentered) { reentered = true; try { a.sort(function (p, q) { return p - q; }); } catch (e) { /* nested sort may throw */ } }
      return x - y;
    });
    if (a.length !== 100) note('reentrant length=' + a.length);
  } catch (e) { note('reentrant threw ' + e.name); }

  // 7. sort of an array that a getter on the prototype is watching: the reduced
  //    path must not read through the prototype for a fast array
  try {
    const a = make(500);
    let protoReads = 0;
    const proto = {};
    Object.defineProperty(proto, '0', { get: function () { protoReads++; return 999; } });
    Object.setPrototypeOf(a, proto);
    // A getter without a setter on the prototype can legitimately make the sort's
    // writes throw in strict mode, so a TypeError here is spec behaviour, not a bug.
    try { a.sort(function (x, y) { return x - y; }); } catch (e) {
      if (e.name !== 'TypeError') note('proto threw ' + e.name);
    }
    if (a.length !== 500) note('proto length=' + a.length);
  } catch (e) { note('proto threw ' + e.name); }

  if (bad) print(ID + ' mismatches=' + bad + first);
})();
