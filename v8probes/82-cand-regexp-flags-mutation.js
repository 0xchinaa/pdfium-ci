// 82-cand-regexp-flags-mutation.js
// Candidate probe, first on the RegExp / string-builtin surface after the typed-array
// thread was closed as negative.
// Hypotheses, one per section:
//   H1  a RegExp instance can carry its own `global`/`sticky`/`unicode` accessors,
//       because those are inherited accessors and an own property shadows them. The
//       engine reads flags at the start of replaceAll/split/matchAll; if it reads them
//       again inside the loop, or caches lastIndex across the read, the iteration can
//       run past the subject. Termination and output correctness are the checks.
//   H2  `exec` can return an array-like whose `index` and `0` getters mutate lastIndex
//       and the flags. @@replace and @@split drive exec in a loop; a stale index used
//       after the getter ran is an out-of-range read of the subject.
//   H3  a deep cons string (rope) sliced from a long one exercises String::Flatten on
//       the path into RegExp matching; a wrong offset there reads the wrong bytes.
//   H4  `split`'s limit conversion runs user code between the engine's own steps.
// Each section prints OBS lines and asserts only what is unambiguous: termination
// within a bound, output length, and the exact expected string.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-82-regexp-flags-mutation';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }

  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  // H1: own accessors shadowing the flag getters, flipping on every read.
  run('H1', function () {
    const re = /a/g;
    let globalReads = 0;
    Object.defineProperty(re, 'global', {
      get: function () { globalReads++; return globalReads % 2 === 1; },
      configurable: true
    });
    let out = null, threw = null;
    try { out = 'aaaa'.replaceAll(re, 'b'); } catch (e) { threw = e.name; }
    print('OBS-H1 replaceAll with flipping global: globalReads=' + globalReads +
          ' threw=' + threw + ' out=' + out);

    const re2 = /a/y;
    let stickyReads = 0;
    Object.defineProperty(re2, 'sticky', {
      get: function () { stickyReads++; return stickyReads % 2 === 1; },
      configurable: true
    });
    let parts = null, threw2 = null;
    try { parts = 'aaa'.split(re2); } catch (e) { threw2 = e.name; }
    print('OBS-H1 split with flipping sticky: stickyReads=' + stickyReads +
          ' threw=' + threw2 + ' parts=' + (parts ? JSON.stringify(parts) : 'none'));

    const re3 = /a/gu;
    let unicodeReads = 0;
    Object.defineProperty(re3, 'unicode', {
      get: function () { unicodeReads++; return unicodeReads % 2 === 1; },
      configurable: true
    });
    let matches = null, threw3 = null;
    try {
      matches = [];
      let guard = 0;
      for (const m of 'aaa'.matchAll(re3)) { matches.push(m[0]); if (++guard > 100) break; }
    } catch (e) { threw3 = e.name; }
    print('OBS-H1 matchAll with flipping unicode: unicodeReads=' + unicodeReads +
          ' threw=' + threw3 + ' matches=' + JSON.stringify(matches));
    if (matches) expect(matches.length <= 100, 'H1 matchAll did not terminate');
  });

  // H2: exec returning an array-like with mutating getters.
  run('H2', function () {
    const subject = 'abcabcabc';
    let execCalls = 0;
    const re = /abc/g;
    const realExec = RegExp.prototype.exec;
    re.exec = function (s) {
      execCalls++;
      const m = realExec.call(this, s);
      if (!m) return null;
      const idx = m.index;
      return {
        length: 1,
        0: m[0],
        index: idx,
        input: s,
        get groups() { this.lastIndexSet = true; re.lastIndex = idx + 1; return undefined; }
      };
    };
    let out = null, threw = null;
    try { out = subject.replace(re, 'X'); } catch (e) { threw = e.name; }
    print('OBS-H2 replace with mutating exec result: calls=' + execCalls +
          ' threw=' + threw + ' out=' + out);
    expect(execCalls < 1000, 'H2 replace did not terminate');

    // the same shape through @@split, whose inner loop also drives exec
    const re2 = /b/g;
    let calls2 = 0;
    re2.exec = function (s) {
      calls2++;
      const m = realExec.call(this, s);
      if (!m) return null;
      return { length: 1, 0: m[0], index: m.index, input: s,
               get groups() { re2.lastIndex = m.index + 1; return undefined; } };
    };
    let parts = null, threw2 = null;
    try { parts = subject.split(re2); } catch (e) { threw2 = e.name; }
    print('OBS-H2 split with mutating exec result: calls=' + calls2 +
          ' threw=' + threw2 + ' parts=' + (parts ? JSON.stringify(parts) : 'none'));
    expect(calls2 < 1000, 'H2 split did not terminate');
  });

  // H3: deep cons string sliced, then matched.
  run('H3', function () {
    let s = 'a';
    for (let i = 0; i < 20000; i++) s = s + 'b';
    const sliced = s.slice(19990);            // a SlicedString over a deep rope
    const flat = sliced.split('').join('');
    const replaced = sliced.replace(/b/g, 'c');
    print('OBS-H3 rope depth=20000 slicedLen=' + sliced.length + ' flatLen=' + flat.length +
          ' replaced=' + replaced);
    expect(sliced.length === 11, 'H3 sliced length=' + sliced.length + ' (expected 11)');
    expect(flat === sliced, 'H3 flatten changed the bytes');
    expect(replaced === 'ccccccccccc', 'H3 replace gave ' + replaced);
  });

  // H4: split's limit conversion runs user code between engine steps.
  run('H4', function () {
    const re = /,/g;
    let reads = 0;
    const limit = {
      valueOf: function () {
        reads++;
        re.lastIndex = 99;                    // try to move the engine's position
        return 3;
      }
    };
    const parts = 'a,b,c,d,e'.split(re, limit);
    print('OBS-H4 split with mutating limit: reads=' + reads + ' parts=' + JSON.stringify(parts));
    expect(Array.isArray(parts) && parts.length <= 3, 'H4 split length=' + parts.length);
  });

  // H5: @@species replaced on a RegExp subclass driven through split.
  run('H5', function () {
    class MyRe extends RegExp {}
    const re = new MyRe(',', 'g');
    let made = 0;
    // RegExp[Symbol.species] is a getter-only accessor, so the subclass has to get its
    // own property rather than assigning through the inherited one
    Object.defineProperty(MyRe, Symbol.species, {
      value: function () { made++; return new MyRe(','); },
      configurable: true
    });
    let parts = null, threw = null;
    try { parts = 'a,b,c'.split(re); } catch (e) { threw = e.name; }
    print('OBS-H5 split with species: made=' + made + ' threw=' + threw +
          ' parts=' + (parts ? JSON.stringify(parts) : 'none'));
    delete MyRe[Symbol.species];
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('82-ok');
  }
})();
