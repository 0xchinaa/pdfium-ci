// 78-cand-at-flat-findlast-mutation.js
// Candidate probe: the same captured-length shape in code paths not yet probed -
// findLast/findLastIndex walking backwards while the callback mutates the receiver,
// Array.prototype.at with an index conversion that mutates, flat/flatMap with a
// mutating callback, and String.prototype.replaceAll driven through a @@replace
// getter on the pattern.
// Why these: findLast walks from a captured length down to 0, so a receiver that
// shrinks under it reads indices above the new length; `at` runs ToIntegerOrInfinity
// on its argument before reading, so a valueOf can shrink or detach a typed array
// between the length read and the element read; replaceAll reads the pattern's
// @@replace, which can run arbitrary code before the search begins.
// The assertions are the memory-safety invariants only: no crash, reads stay inside
// the backing store, and a detached buffer is never read. The behavioural outcomes
// (which values a callback sees, how many times it runs) are printed as OBS lines so
// the two pins and Node can be diffed instead of assumed equal.
// Receiver-level mutations, not prototype patches, so cases can share a process.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-78-at-flat-findlast-mutation';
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

  // A. findLast / findLastIndex where the callback truncates the receiver. The walk
  //    starts at the captured length, so after the truncation it is reading indices
  //    that no longer exist; those reads must come back as undefined, not as stale
  //    elements and not as a crash.
  run('A', function () {
    const a = mk(8);
    let calls = 0;
    const seen = [];
    const out = a.findLast(function (v, i) {
      calls++;
      seen.push(i);
      if (i === 7) a.length = 2;
      return false;
    });
    expect(out === undefined, 'A findLast result=' + out);
    print('OBS-A findLast truncate calls=' + calls + ' indices=' + JSON.stringify(seen));

    const b = mk(8);
    let idx = 0;
    const res = b.findLastIndex(function (v, i) {
      idx++;
      if (i === 7) b.length = 2;
      return v === 99;
    });
    expect(res === -1, 'A findLastIndex result=' + res);
    print('OBS-A2 findLastIndex truncate calls=' + idx + ' result=' + res);
  });

  // B. findLastIndex where the callback dictionary-modes and kind-flips the receiver.
  run('B', function () {
    const a = mk(8);
    let calls = 0;
    const out = a.findLastIndex(function (v, i) {
      calls++;
      if (i === 6) { for (let k = 0; k < 40; k++) delete a[k]; a[0] = 1.5; }
      return false;
    });
    expect(out === -1, 'B findLastIndex result=' + out);
    print('OBS-B findLastIndex dictionary calls=' + calls);
  });

  // C. Array.prototype.at with an index valueOf that shrinks the receiver.
  run('C', function () {
    const a = mk(8);
    const v = a.at({ valueOf: function () { a.length = 2; return 6; } });
    print('OBS-C array at after shrink=' + v + ' length=' + a.length);
    expect(v === undefined, 'C at returned ' + v + ' for an index past the new length');

    // typed array on a resizable buffer: the valueOf shrinks the buffer after the
    // index conversion begins
    const ab = new ArrayBuffer(16, { maxByteLength: 64 });
    const ta = new Uint8Array(ab);
    for (let i = 0; i < 16; i++) ta[i] = i + 1;
    const tv = ta.at({ valueOf: function () { ab.resize(4); return 10; } });
    print('OBS-C2 typedarray at after shrink=' + tv);
    expect(tv === undefined, 'C typed array at returned ' + tv + ' past the new length');

    // and the same with a detach
    const ab2 = new ArrayBuffer(16);
    const ta2 = new Uint8Array(ab2);
    for (let i = 0; i < 16; i++) ta2[i] = i + 1;
    let dt = 'none', threw = null;
    try { dt = ta2.at({ valueOf: function () { ab2.transfer(); return 3; } }); }
    catch (e) { threw = e.name; }
    print('OBS-C3 typedarray at after detach value=' + dt + ' threw=' + threw);
    expect(threw !== null || dt === undefined, 'C detached at returned ' + dt);
  });

  // D. flat / flatMap where the callback mutates the source.
  run('D', function () {
    const a = mk(8);
    let calls = 0;
    const out = a.flatMap(function (v, i) {
      calls++;
      if (i === 1) a.length = 3;
      return [v];
    });
    print('OBS-D flatMap truncate calls=' + calls + ' len=' + out.length + ' out=' + JSON.stringify(out));

    const nested = [[1, 2], [3, [4, 5]], 6];
    const flat = nested.flat(2);
    expect(flat.length === 6 && flat[5] === 6, 'D flat=' + JSON.stringify(flat));

    // a holey source whose getter deletes the rest mid-flatten
    const src = mk(4);
    Object.defineProperty(src, 2, { get: function () { src.length = 2; return 3; }, configurable: true });
    const flat2 = src.flat();
    print('OBS-D2 flat holey out=' + JSON.stringify(flat2));
  });

  // E. replaceAll driven through a @@replace getter on the pattern.
  run('E', function () {
    const s = 'aaa';
    let getterCalls = 0;
    const pattern = {
      get [Symbol.replace]() {
        getterCalls++;
        return function (str, repl) { return 'X' + str.length; };
      }
    };
    const out = s.replaceAll(pattern, 'b');
    print('OBS-E replaceAll getterCalls=' + getterCalls + ' out=' + out);
    expect(getterCalls === 1, 'E @@replace getter calls=' + getterCalls + ' (expected 1)');

    // a @@replace getter that throws: the throw must propagate, not be swallowed
    const bad = { get [Symbol.replace]() { throw new RangeError('boom'); } };
    let threw = null;
    try { 'abc'.replaceAll(bad, 'x'); } catch (e) { threw = e.name; }
    expect(threw === 'RangeError', 'E throwing @@replace gave ' + threw);
  });

  // F. replaceAll with a regexp whose lastIndex is manipulated by a getter on the
  //    replacement function's arguments, and with a string pattern whose toString
  //    mutates shared state.
  run('F', function () {
    let toStrings = 0;
    const pat = { toString: function () { toStrings++; return 'a'; } };
    const out = 'aaa'.replaceAll(pat, 'b');
    print('OBS-F replaceAll toString calls=' + toStrings + ' out=' + out);
    expect(out === 'bbb', 'F replaceAll out=' + out);

    const re = /a/g;
    const out2 = 'aaa'.replaceAll(re, function (m, off) { return String(off); });
    print('OBS-F2 replaceAll regexp offsets=' + out2 + ' lastIndex=' + re.lastIndex);
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('78-ok');
  }
})();
