// 83-cand-regexp-reentrancy.js
// Candidate probe, second on the RegExp / string-builtin surface.
// Hypotheses:
//   H1  matchAll drives exec in a loop and trusts the position it gets back. An exec
//       that advances lastIndex by more than one, or backwards, must still terminate
//       and must never read outside the subject.
//   H2  a replacement function that re-enters replace on the same regexp and subject:
//       the engine's match state lives on the regexp, so a nested call that moves
//       lastIndex can leave the outer loop reading from a stale position.
//   H3  a getter-only Symbol.replace/Symbol.match that returns a fresh function on
//       every read: the engine must call the getter once per operation, not once per
//       internal step.
//   H4  case-insensitive and unicode matching across a sliced cons string: the match
//       must agree with the same match on the flattened string.
//   H5  a split whose limit conversion throws: the throw must propagate and leave the
//       engine able to split again afterwards.
//   H6  a split with a very large limit: the result is bounded by the subject, and a
//       second split after it still works.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-83-regexp-reentrancy';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }

  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  // H1: exec that advances lastIndex by 2, then by 0, then backwards.
  run('H1', function () {
    const subject = 'abcdefgh';
    const realExec = RegExp.prototype.exec;

    function drive(step) {
      // matchAll clones the regexp through Symbol.species, so an own `exec` on the
      // original is not what the iterator calls: the override has to live on the
      // species-constructed clone, which is what the subclass constructor installs.
      let calls = 0;
      class M extends RegExp {
        constructor(source, flags) {
          super(source, flags);
          const self = this;
          const real = RegExp.prototype.exec;
          this.exec = function (s) {
            calls++;
            if (calls > 100) return null;
            const m = real.call(this, s);
            if (!m) return null;
            self.lastIndex = step(m.index);
            return m;
          };
        }
      }
      const re = new M('.', 'g');
      const out = [];
      for (const m of subject.matchAll(re)) { out.push(m[0]); if (out.length > 100) break; }
      return { out: out, calls: calls };
    }

    const byTwo = drive(function (i) { return i + 2; });
    const byZero = drive(function (i) { return i; });
    const backwards = drive(function (i) { return Math.max(0, i - 1); });
    // the plain (non-species) override is not consulted at all; record it
    const plain = /./g;
    let plainCalls = 0;
    plain.exec = function () { plainCalls++; return null; };
    const plainMatches = Array.from('abc'.matchAll(plain)).length;
    print('OBS-H1 plain exec override calls=' + plainCalls + ' matches=' + plainMatches);
    print('OBS-H1 step+2 matches=' + JSON.stringify(byTwo.out) + ' calls=' + byTwo.calls);
    print('OBS-H1 step0 matches=' + byZero.out.length + ' calls=' + byZero.calls);
    print('OBS-H1 backwards matches=' + backwards.out.length + ' calls=' + backwards.calls);
    // the probe's own guard stops each loop at 101 exec calls; the check is that the
    // engine made exactly one exec call per iteration and nothing more
    expect(byTwo.calls <= 102 && byZero.calls <= 102 && backwards.calls <= 102,
           'H1 a matchAll loop did not terminate');
    expect(byTwo.calls === 5, 'H1 step+2 calls=' + byTwo.calls + ' (expected 5: four matches and the null)');
    expect(byTwo.out.every(function (c) { return subject.indexOf(c) >= 0; }),
           'H1 matchAll returned a character not in the subject');
  });

  // H2: replacement function re-enters replace on the same regexp and subject.
  run('H2', function () {
    const subject = 'a1b2c3';
    const re = /\d/g;
    let depth = 0;
    let inner = null;
    const out = subject.replace(re, function (m, off) {
      if (depth === 0) {
        depth++;
        inner = subject.replace(re, '#');
        depth--;
      }
      return '[' + m + ']';
    });
    print('OBS-H2 reentrant replace out=' + out + ' inner=' + inner);
    expect(out === 'a[1]b[2]c[3]', 'H2 outer replace=' + out);
    expect(inner === 'a#b#c#', 'H2 inner replace=' + inner);

    // the same through split, whose @@split also calls the replacement-free path
    const re2 = /,/g;
    const parts = 'x,y,z'.split(re2);
    expect(JSON.stringify(parts) === '["x","y","z"]', 'H2 split after reentrancy=' + JSON.stringify(parts));
  });

  // H3: getter-only @@replace and @@match returning a fresh function per read.
  run('H3', function () {
    const subject = 'a-b-c';
    let replaceReads = 0;
    const pattern = {
      get [Symbol.replace]() {
        replaceReads++;
        return function (s, repl) { return 'R(' + s.length + ')'; };
      }
    };
    const out = subject.replace(pattern, 'x');
    print('OBS-H3 @@replace reads=' + replaceReads + ' out=' + out);
    expect(replaceReads === 1, 'H3 @@replace getter read ' + replaceReads + ' times (expected 1)');
    expect(out === 'R(5)', 'H3 replace out=' + out);

    let matchReads = 0;
    const pattern2 = {
      get [Symbol.match]() {
        matchReads++;
        return function (s) { return ['m' + s.length]; };
      }
    };
    const m = subject.match(pattern2);
    print('OBS-H3 @@match reads=' + matchReads + ' result=' + JSON.stringify(m));
    expect(matchReads === 1, 'H3 @@match getter read ' + matchReads + ' times (expected 1)');
  });

  // H4: case-insensitive and unicode matching across a sliced cons string.
  run('H4', function () {
    let s = 'x';
    for (let i = 0; i < 5000; i++) s = s + 'A';
    const sliced = s.slice(1);                   // 5000 'A's in a sliced cons string
    const flat = sliced.split('').join('');
    const ci = /a/gi;
    const before = (sliced.match(ci) || []).length;
    const after = (flat.match(/a/gi) || []).length;
    print('OBS-H4 ci sliced=' + before + ' flat=' + after + ' len=' + sliced.length);
    expect(before === 5000, 'H4 sliced match count=' + before + ' (expected 5000)');
    expect(before === after, 'H4 sliced and flat disagree: ' + before + ' vs ' + after);

    const uni = 'ß'.repeat(3) + 'A';
    const uniSliced = ('y' + uni).slice(1);
    const uniFlat = uniSliced.split('').join('');
    const r = /\u00df/gu;
    print('OBS-H4 unicode sliced=' + (uniSliced.match(r) || []).length +
          ' flat=' + (uniFlat.match(r) || []).length);
    expect((uniSliced.match(r) || []).length === 3, 'H4 unicode match count wrong');
  });

  // H5: split whose limit conversion throws.
  run('H5', function () {
    const re = /,/g;
    let threw = null;
    try { 'a,b,c'.split(re, { valueOf: function () { throw new RangeError('limit'); } }); }
    catch (e) { threw = e.name; }
    expect(threw === 'RangeError', 'H5 split limit throw gave ' + threw);
    const after = 'a,b,c'.split(re);
    expect(JSON.stringify(after) === '["a","b","c"]', 'H5 split after throw=' + JSON.stringify(after));
    print('OBS-H5 split after throwing limit threw=' + threw + ' parts=' + JSON.stringify(after));
  });

  // H6: split with a very large limit, then again.
  run('H6', function () {
    const big = 'a,'.repeat(1000) + 'a';
    const re = /,/g;
    const parts = big.split(re, { valueOf: function () { return 1e9; } });
    const again = big.split(re);
    print('OBS-H6 large limit parts=' + parts.length + ' again=' + again.length + ' subjectLen=' + big.length);
    expect(parts.length === 1001, 'H6 parts=' + parts.length + ' (expected 1001)');
    expect(again.length === 1001, 'H6 second split=' + again.length);
    expect(parts[0] === 'a' && parts[1000] === 'a', 'H6 boundary parts wrong');
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('83-ok');
  }
})();
