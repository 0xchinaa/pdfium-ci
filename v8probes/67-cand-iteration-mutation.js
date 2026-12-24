// 67-cand-iteration-mutation.js
// Candidate probe: the array iteration builtins reduced by TurboFan must tolerate a
// callback that changes the receiver while the loop runs. The reducer's
// SafeLoadElement re-loads the length and bounds-checks each index after the
// callback, so the observable behaviour must stay the spec's: the length is
// captured once, map's result keeps the captured length, and nothing may read or
// write outside the current backing store.
// These are receiver mutations, not prototype patches, so several cases can share
// one process without masking each other.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-67-iteration-mutation';
  let bad = 0, first = '';

  function make(n) {
    const a = new Array(n);
    for (let i = 0; i < n; i++) a[i] = i;
    return a;
  }
  function note(what) { bad++; if (!first) first = ' ' + what; }

  // map: result keeps the length captured at call time even if the callback
  // truncates the receiver on its first visit
  try {
    const a = make(2000);
    let calls = 0;
    const r = a.map(function (v) { calls++; if (calls === 1) a.length = 3; return v * 2; });
    if (r.length !== 2000) note('map result length=' + r.length + ' want=2000');
    if (r[0] !== 0) note('map[0]=' + r[0] + ' want=0');
  } catch (e) { note('map threw ' + e.name); }

  // filter: result contains only values the predicate accepted before truncation
  try {
    const a = make(2000);
    let calls = 0;
    const r = a.filter(function (v) { calls++; if (calls === 1) a.length = 5; return v % 2 === 0; });
    for (let i = 0; i < r.length; i++) {
      if (r[i] % 2 !== 0) { note('filter kept odd value ' + r[i]); break; }
    }
    if (r.length > 2000) note('filter result length=' + r.length);
  } catch (e) { note('filter threw ' + e.name); }

  // forEach / reduce / some / every / find / findLast with a callback that
  // truncates, then check the callback count stays within bounds
  // cont is the value the callback returns so the builtin keeps iterating: every
  // stops on false, some and find stop on true, forEach and reduce ignore it.
  const builtins = [
    ['forEach', function (a, cb) { return a.forEach(cb); }, undefined],
    ['reduce', function (a, cb) { return a.reduce(cb, 0); }, undefined],
    ['some', function (a, cb) { return a.some(cb); }, false],
    ['every', function (a, cb) { return a.every(cb); }, true],
    ['find', function (a, cb) { return a.find(cb); }, false],
    ['findLast', function (a, cb) { return a.findLast(cb); }, false]
  ];
  for (let k = 0; k < builtins.length; k++) {
    const name = builtins[k][0];
    const run = builtins[k][1];
    const cont = builtins[k][2];
    try {
      const a = make(1000);
      let calls = 0;
      run(a, function (v) { calls++; if (calls === 2) a.length = 10; return cont; });
      if (calls < 1 || calls > 1000) note(name + ' callback calls=' + calls);
    } catch (e) { note(name + ' threw ' + e.name); }
  }

  // the same builtins with a callback that grows the receiver: the captured length
  // must bound the iteration
  for (let k = 0; k < builtins.length; k++) {
    const name = builtins[k][0];
    const run = builtins[k][1];
    const cont = builtins[k][2];
    try {
      const a = make(10);
      let calls = 0;
      run(a, function (v) { calls++; if (calls < 50) a.push(v); return cont; });
      if (calls !== 10) note(name + ' grow calls=' + calls + ' want=10');
    } catch (e) { note(name + ' grow threw ' + e.name); }
  }

  // a callback that flips the elements kind mid-iteration on a large array
  try {
    const a = make(5000);
    let calls = 0;
    const r = a.map(function (v) {
      calls++;
      if (calls === 3) { a[1] = {}; a[2] = 1.5; }
      return v;
    });
    if (r.length !== 5000) note('kind-flip map length=' + r.length);
  } catch (e) { note('kind-flip threw ' + e.name); }

  // a callback that deletes a run of elements mid-iteration (dictionary transition)
  try {
    const a = make(3000);
    let calls = 0;
    const r = a.filter(function (v) {
      calls++;
      if (calls === 5) { for (let i = 0; i < 3000; i += 2) delete a[i]; }
      return true;
    });
    if (r.length > 3000) note('dictionary filter length=' + r.length);
  } catch (e) { note('dictionary threw ' + e.name); }

  if (bad) print(ID + ' mismatches=' + bad + first);
})();
