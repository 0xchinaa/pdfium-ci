// 53-cand-mutation-attack.js
// Hostile-mutation probe: attack the stability assumptions builtins make about
// their receiver while user code is running inside them (comparator, callback,
// valueOf, toString). This is not a spec-conformance check; it is a crash check.
// Each case mutates the receiver at the worst possible moment, on arrays big enough
// that a fast path that cached length or elements kind would be writing outside its
// backing store if the re-check were missing.
// A crash here is a candidate; a clean run is a negative result for that shape.
// No flags.

(function () {
  'use strict';
  function case_(name, f) {
    try {
      const r = f();
      print('MUT-' + name + '=ok:' + r);
    } catch (e) {
      print('MUT-' + name + '=threw:' + e.name);
    }
  }

  // sort: comparator empties the array
  case_('sort-shrink', function () {
    const a = [];
    for (let i = 0; i < 5000; i++) a.push((i * 37) % 5000);
    let n = 0;
    a.sort(function (x, y) {
      if (n++ === 10) a.length = 0;
      return x - y;
    });
    return a.length;
  });

  // sort: comparator grows the array
  case_('sort-grow', function () {
    const a = [];
    for (let i = 0; i < 2000; i++) a.push((i * 91) % 2000);
    let n = 0;
    a.sort(function (x, y) {
      if (n++ < 500) a.push(n);
      return x - y;
    });
    return a.length;
  });

  // sort: comparator pushes the array into dictionary mode
  case_('sort-dictionary', function () {
    const a = [];
    for (let i = 0; i < 3000; i++) a.push(i);
    let n = 0;
    a.sort(function (x, y) {
      if (n++ === 5) {
        for (let k = 0; k < 3000; k += 2) delete a[k];
        for (let k = 0; k < 500; k++) a['p' + k] = k;
      }
      return x - y;
    });
    return a.length;
  });

  // sort: comparator changes elements kind back and forth
  case_('sort-kind-flip', function () {
    const a = [];
    for (let i = 0; i < 3000; i++) a.push(i);
    let n = 0;
    a.sort(function (x, y) {
      const m = n++ % 3;
      if (m === 0) a[1] = 1.5;          // double
      else if (m === 1) a[2] = {};      // object
      else a[3] = 3;                    // smi again
      return x - y;
    });
    return a.length;
  });

  // sort: array of doubles, comparator makes it holey
  case_('sort-holes', function () {
    const a = [];
    for (let i = 0; i < 4000; i++) a.push(i + 0.5);
    let n = 0;
    a.sort(function (x, y) {
      if (n++ === 20) { delete a[100]; delete a[2000]; a[3000] = undefined; }
      return x - y;
    });
    return a.length;
  });

  // forEach / map: callback truncates the receiver
  case_('foreach-truncate', function () {
    const a = [];
    for (let i = 0; i < 3000; i++) a.push(i);
    let seen = 0;
    a.forEach(function (v) { seen++; if (seen === 5) a.length = 1; });
    return seen;
  });

  case_('map-truncate', function () {
    const a = [];
    for (let i = 0; i < 3000; i++) a.push(i);
    let seen = 0;
    const r = a.map(function (v) { seen++; if (seen === 5) a.length = 0; return v; });
    return r.length;
  });

  // join: toString truncates the receiver
  case_('join-truncate', function () {
    const a = [];
    for (let i = 0; i < 1000; i++) a.push({ toString: function () { if (a.length > 900) a.length = 2; return 'x'; } });
    return a.join(',').length;
  });

  // splice: valueOf on the delete count mutates the array
  case_('splice-mutate', function () {
    const a = [];
    for (let i = 0; i < 1000; i++) a.push(i);
    const d = { valueOf: function () { a.length = 3; return 5; } };
    const removed = a.splice(1, d);
    return removed.length + ':' + a.length;
  });

  // concat: @@isConcatSpreadable getter truncates the source
  case_('concat-spreadable-mutate', function () {
    const a = [];
    for (let i = 0; i < 1000; i++) a.push(i);
    Object.defineProperty(a, Symbol.isConcatSpreadable, {
      get: function () { a.length = 5; return true; }
    });
    const r = [0].concat(a);
    return r.length;
  });

  // slice: valueOf on start truncates the source
  case_('slice-mutate', function () {
    const a = [];
    for (let i = 0; i < 1000; i++) a.push(i);
    const s = { valueOf: function () { a.length = 2; return 0; } };
    const r = a.slice(s, 900);
    return r.length;
  });

  // Array.from / of with a mutating length getter
  case_('from-lengthgetter', function () {
    let calls = 0;
    const o = {};
    Object.defineProperty(o, 'length', { get: function () { calls++; return calls < 3 ? 1000 : 3; } });
    for (let i = 0; i < 1000; i++) o[i] = i;
    return Array.from(o).length;
  });

  // push in a loop while the array is turned into a dictionary by a proxy-free
  // delete, then push again: length bookkeeping must stay exact
  case_('push-dictionary', function () {
    const a = [];
    for (let i = 0; i < 2000; i++) a.push(i);
    for (let i = 0; i < 2000; i += 2) delete a[i];
    for (let i = 0; i < 100; i++) a.push(-i);
    return a.length;
  });
})();
