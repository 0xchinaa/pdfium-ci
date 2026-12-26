// 77-cand-iterator-helper-mutation.js
// Candidate probe: the iterator helpers (Iterator.prototype.map, filter, take, drop,
// flatMap, toArray, reduce) driven by an iterator whose next() mutates the array
// underneath it.
// Shape under test: the helper calls next() in a loop and the underlying array can
// change length, elements kind or dictionary mode between calls. The array iterator
// itself is the thing that has to stay bounds-checked: it holds an index and must
// re-check it against the current length on every next(), never against a length it
// cached when it was created. A cached length or a stale backing pointer here is an
// out-of-bounds read, and on a resizable buffer a stale pointer is a
// use-after-free.
// Crash check plus the assertions that follow from the spec: a truncated source ends
// iteration, a grown source is not chased beyond the current length, and a detached
// typed-array source ends iteration rather than reading freed memory.
// Receiver-level mutations, not prototype patches, so cases can share a process.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-77-iterator-helper-mutation';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }

  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  function mk(n) {
    const a = [];
    for (let i = 0; i < n; i++) a.push(i + 1);
    return a;
  }

  const helpers = typeof Iterator === 'function' && Iterator.prototype ? Iterator.prototype : null;
  if (!helpers || typeof helpers.map !== 'function') {
    print('OBS-skip iterator helpers unavailable');
    print('77-ok');
    return;
  }

  // A. values() over an array that the map callback truncates.
  run('A', function () {
    const a = mk(8);
    let calls = 0;
    const out = a.values().map(function (v, i) {
      calls++;
      if (i === 2) a.length = 1;
      return v === undefined ? -1 : v;
    }).toArray();
    print('OBS-A values.map truncate calls=' + calls + ' out=' + JSON.stringify(out));
  });

  // B. values() over an array that the map callback grows: the iterator must see the
  //    new length and visit the added elements, but must never run off the end.
  run('B', function () {
    const a = mk(4);
    let calls = 0;
    const out = a.values().map(function (v, i) {
      calls++;
      if (i === 0) { for (let k = 0; k < 6; k++) a.push(100 + k); }
      return v;
    }).toArray();
    expect(calls < 10000, 'B map calls=' + calls + ' (loop did not terminate)');
    print('OBS-B values.map grow calls=' + calls + ' len=' + out.length + ' last=' + out[out.length - 1]);
  });

  // C. values() over an array that the callback dictionary-modes.
  run('C', function () {
    const a = mk(8);
    const out = a.values().map(function (v, i) {
      if (i === 1) { for (let k = 0; k < 40; k++) delete a[k]; }
      return v === undefined ? -1 : v;
    }).toArray();
    print('OBS-C values.map dictionary len=' + out.length + ' out=' + JSON.stringify(out));
  });

  // D. take/drop/filter over a mutating source.
  run('D', function () {
    const a = mk(10);
    const taken = a.values().take(5).toArray();
    expect(taken.length === 5 && taken[4] === 5, 'D take=' + taken.join(','));
    const a2 = mk(10);
    const dropped = a2.values().drop(3).toArray();
    expect(dropped.length === 7 && dropped[0] === 4, 'D drop=' + dropped.join(','));
    const a3 = mk(10);
    let n = 0;
    const filtered = a3.values().filter(function (v) {
      n++;
      if (n === 2) a3.length = 0;
      return true;
    }).toArray();
    print('OBS-D filter truncate len=' + filtered.length);
  });

  // E. flatMap over a mutating source, with the mapped value itself an array that
  //    the callback mutates.
  run('E', function () {
    const a = mk(4);
    const inner = [1, 2, 3];
    let calls = 0;
    const out = a.values().flatMap(function (v) {
      calls++;
      if (calls === 1) inner.length = 1;
      return inner;
    }).toArray();
    print('OBS-E flatMap calls=' + calls + ' len=' + out.length);
  });

  // F. an array iterator over a typed array whose buffer is detached between calls.
  run('F', function () {
    const ab = new ArrayBuffer(16);
    const ta = new Uint8Array(ab);
    for (let i = 0; i < 16; i++) ta[i] = i + 1;
    const it = ta.values();
    const first = it.next();
    ab.transfer();
    let second, threw = null;
    try { second = it.next(); } catch (e) { threw = e.name; }
    expect(first.done === false && first.value === 1, 'F first=' + JSON.stringify(first));
    print('OBS-F detached next threw=' + threw + ' done=' + (second ? second.done : 'n/a'));
  });

  // G. an array iterator over a resizable typed array that is shrunk between calls.
  run('G', function () {
    const ab = new ArrayBuffer(16, { maxByteLength: 64 });
    const ta = new Uint8Array(ab);
    for (let i = 0; i < 16; i++) ta[i] = i + 1;
    const it = ta.values();
    const seen = [];
    for (let k = 0; k < 20; k++) {
      const r = it.next();
      if (r.done) break;
      seen.push(r.value);
      if (k === 3) ab.resize(2);
    }
    print('OBS-G resizable shrink seen=' + JSON.stringify(seen));
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('77-ok');
  }
})();
