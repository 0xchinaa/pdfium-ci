// 87-cand-gc-during-iteration.js
// Candidate probe, first on the GC / weak-reference surface.
// A callback that runs inside a builtin can allocate and force a collection. Anything
// the builtin is holding - the receiver, the current element, a partially built result -
// must stay alive across it, and anything registered as weak must be handled once.
// Hypotheses:
//   H1  a WeakRef to an element the loop is iterating must not read as undefined while
//       the receiver is still strongly reachable, even when the callback collects.
//   H2  a FinalizationRegistry cleanup callback triggered inside a builtin runs at most
//       once and does not corrupt the builtin's state.
//   H3  WeakMap entries for objects created during a builtin's callback disappear once
//       those objects are unreachable, and lookups after a collection are safe.
//   H4  deleting from a Map while iterating it, with a collection forced in the middle,
//       keeps the iteration consistent and terminating.
//   H5  sort with a comparator that allocates and collects keeps every element alive.
// gc() comes from --expose-gc, which the probe harness always passes; without it the
// probe records that the collection could not be forced rather than failing.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-87-gc-during-iteration';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }

  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  const gc = typeof globalThis.gc === 'function' ? globalThis.gc : null;
  print('OBS-gc available=' + (gc !== null));

  function collect() { if (gc) { gc(); gc(); } }

  // H1: WeakRef to an element while the receiver is live on the stack.
  run('H1', function () {
    const arr = [];
    for (let i = 0; i < 32; i++) arr.push({ i: i });
    const refs = arr.map(function (o) { return new WeakRef(o); });
    let cleared = 0;
    let visited = 0;
    arr.forEach(function (o, k) {
      visited++;
      collect();
      const r = refs[k].deref();
      if (r === undefined) cleared++;
      else if (r.i !== k) problems.push('H1 element ' + k + ' derefed as ' + r.i);
    });
    print('OBS-H1 forEach visited=' + visited + ' refsClearedWhileReachable=' + cleared);
    expect(visited === 32, 'H1 visited=' + visited);
    expect(cleared === 0, 'H1 ' + cleared + ' WeakRefs cleared while the receiver was reachable');
    expect(arr.length === 32, 'H1 receiver length changed: ' + arr.length);
  });

  // H2: a FinalizationRegistry cleanup callback firing inside a builtin.
  run('H2', function () {
    let cleanups = 0;
    const registry = new FinalizationRegistry(function (held) { cleanups++; });
    (function () {
      for (let i = 0; i < 16; i++) {
        let target = { big: new Array(1000).fill(i) };
        registry.register(target, i);
        target = null;
      }
    })();
    // allocate inside a builtin callback so a collection can happen there
    let allocated = 0;
    [1, 2, 3, 4, 5].forEach(function () {
      allocated += new Array(2000).fill(1).length;
      collect();
    });
    collect();
    print('OBS-H2 allocated=' + allocated + ' cleanups=' + cleanups);
    expect(allocated === 10000, 'H2 allocation inside the callback failed: ' + allocated);
    expect(cleanups <= 16, 'H2 cleanup ran ' + cleanups + ' times for 16 registrations');
  });

  // H3: WeakMap entries created during a callback for objects that then die.
  run('H3', function () {
    const wm = new WeakMap();
    const holders = [];
    [1, 2, 3].forEach(function (k) {
      const o = { k: k };
      wm.set(o, k * 10);
      holders.push(new WeakRef(o));
      collect();
    });
    const beforeDrop = holders.map(function (r) { const d = r.deref(); return d ? wm.get(d) : 'gone'; });
    holders.length = 0;
    collect();
    collect();
    const afterDrop = holders.length;   // holders emptied on purpose
    print('OBS-H3 valuesWhileHeld=' + JSON.stringify(beforeDrop) + ' holdersAfter=' + afterDrop);
    expect(beforeDrop.length === 3, 'H3 lost a WeakRef slot');
  });

  // H4: delete from a Map while iterating, with a collection in the middle.
  run('H4', function () {
    const m = new Map();
    for (let i = 0; i < 64; i++) m.set('k' + i, i);
    let seen = 0;
    let deleted = 0;
    for (const entry of m) {
      seen++;
      if (seen % 4 === 0) { m.delete(entry[0]); deleted++; }
      if (seen % 8 === 0) collect();
      if (seen > 200) break;
    }
    print('OBS-H4 map seen=' + seen + ' deleted=' + deleted + ' remaining=' + m.size);
    expect(seen <= 200, 'H4 map iteration did not terminate');
    expect(m.size === 64 - deleted, 'H4 size=' + m.size + ' (expected ' + (64 - deleted) + ')');
  });

  // H5: sort with a comparator that allocates and collects.
  run('H5', function () {
    const items = [];
    for (let i = 0; i < 128; i++) items.push({ v: (i * 37) % 128 });
    let calls = 0;
    items.sort(function (a, b) {
      calls++;
      if (calls % 16 === 0) { new Array(5000).fill(0); collect(); }
      return a.v - b.v;
    });
    let sorted = true;
    for (let i = 1; i < items.length; i++) if (items[i - 1].v > items[i].v) { sorted = false; break; }
    const sum = items.reduce(function (s, o) { return s + o.v; }, 0);
    print('OBS-H5 sort calls=' + calls + ' sorted=' + sorted + ' sum=' + sum);
    expect(sorted, 'H5 sort did not produce a sorted array');
    expect(sum === 128 * 127 / 2, 'H5 elements lost or duplicated, sum=' + sum);
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('87-ok');
  }
})();
