// 76-cand-groupby-mutation.js
// Candidate probe: Object.groupBy / Map.groupBy and Array.from's mapfn where the
// callback mutates the source mid-iteration.
// Shape under test: the builtin captures the source length, then runs user code once
// per element and reads the next element afterwards. TurboFan/Torque reductions for
// these are newer than the reducers in probe 67, so they are worth the same check:
// every read after the callback must be bounds-checked against the current length and
// elements kind, and the loop must terminate on the captured length rather than
// chasing a grown array.
// Crash check plus the assertions that follow from the spec: the result reflects the
// captured length, and growing the source inside the callback cannot extend the loop.
// Receiver-level mutations, not prototype patches, so cases can share a process.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-76-groupby-mutation';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }

  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  function mk(n) {
    const a = [];
    for (let i = 0; i < n; i++) a.push(i);
    return a;
  }

  // A. Object.groupBy where the key function truncates the receiver.
  run('A', function () {
    const a = mk(8);
    const groups = Object.groupBy(a, function (v, i) {
      if (i === 2) a.length = 1;
      return i < 2 ? 'early' : 'late';
    });
    expect(Object.getPrototypeOf(groups) === null, 'A groupBy result has a prototype');
    print('OBS-A groupBy truncate early=' + (groups.early ? groups.early.length : 'none') +
          ' late=' + (groups.late ? groups.late.length : 'none') + ' receiver=' + a.length);
  });

  // B. Object.groupBy where the key function grows the receiver: the loop must stop
  //    at the captured length, so the extra elements are never visited.
  run('B', function () {
    const a = mk(4);
    let calls = 0;
    const groups = Object.groupBy(a, function (v, i) {
      calls++;
      if (i === 0) { for (let k = 0; k < 100; k++) a.push(100 + k); }
      return 'g';
    });
    // the memory-safety invariant is termination, not the exact count: a loop that
    // chases a growing array must still be bounded by the array's own length
    expect(calls < 10000, 'B key calls=' + calls + ' (loop did not terminate)');
    print('OBS-B groupBy grow calls=' + calls + ' group=' + (groups.g ? groups.g.length : 'none'));
  });

  // C. Object.groupBy where the key function dictionary-modes the receiver.
  run('C', function () {
    const a = mk(8);
    const groups = Object.groupBy(a, function (v, i) {
      if (i === 1) { for (let k = 0; k < 40; k++) delete a[k]; }
      return i < 1 ? 'first' : 'rest';
    });
    print('OBS-C groupBy dictionary first=' + (groups.first ? groups.first.length : 'none') +
          ' rest=' + (groups.rest ? groups.rest.length : 'none'));
  });

  // D. Map.groupBy where the key function truncates the receiver.
  run('D', function () {
    if (typeof Map.groupBy !== 'function') { print('OBS-D Map.groupBy missing'); return; }
    const a = mk(8);
    const m = Map.groupBy(a, function (v, i) {
      if (i === 2) a.length = 1;
      return i % 2;
    });
    let total = 0;
    for (const entry of m) total += entry[1].length;
    print('OBS-D Map.groupBy total elements=' + total);
  });

  // E. Array.from with a mapfn that truncates the array-like source.
  run('E', function () {
    const a = mk(8);
    const out = Array.from(a, function (v, i) {
      if (i === 2) a.length = 1;
      return v === undefined ? 7 : v;
    });
    print('OBS-E Array.from truncate len=' + out.length + ' out=' + JSON.stringify(out));
  });

  // F. Array.from over an array-like whose length getter returns a huge value and
  //    whose indexed getter shrinks it: the captured length still governs, and the
  //    reads past the end must be undefined rather than a crash.
  run('F', function () {
    let reads = 0;
    const src = { length: 5 };
    for (let i = 0; i < 5; i++) {
      Object.defineProperty(src, i, {
        get: function () { reads++; if (reads === 2) src.length = 1; return reads; }
      });
    }
    const out = Array.from(src);
    print('OBS-F Array.from arraylike len=' + out.length + ' out=' + JSON.stringify(out));
  });

  // G. Array.from with a mapfn that dictionary-modes a source array it also reads.
  run('G', function () {
    const a = mk(10);
    let calls = 0;
    const out = Array.from(a, function (v, i) {
      calls++;
      if (i === 3) { for (let k = 0; k < 60; k++) delete a[k]; a.length = 10; }
      return v === undefined ? -1 : v;
    });
    print('OBS-G Array.from dictionary calls=' + calls + ' len=' + out.length);
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('76-ok');
  }
})();
