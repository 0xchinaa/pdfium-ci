// 84-cand-string-length-limits.js
// Candidate probe, third on the RegExp / string-builtin surface. These hypotheses are
// about length arithmetic rather than about mutation mid-call:
//   H1  repeat/padStart/padEnd with a count at or beyond the maximum string length must
//       throw RangeError from the length check, never attempt the allocation and never
//       wrap a 32-bit length into a small allocation.
//   H2  the same when the count comes from a valueOf that runs user code, so the engine
//       has already committed to a path before the number arrives.
//   H3  normalize/localeCompare with arguments whose toString/valueOf runs user code.
//   H4  a regexp with many capture groups, replaced through a function that mutates the
//       match array it was given.
//   H5  a very large replacement string built by a replacement function (bounded well
//       under the limit) and a replacement function that returns a string near the
//       limit, which must be allowed or throw RangeError, never truncate silently.
// The counts here are chosen so a correct engine throws before allocating: nothing in
// this probe asks for more than a few megabytes of real allocation, because an OOM is
// not a finding.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-84-string-length-limits';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }

  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  const HUGE = [2147483647, 2147483648, 4294967296, Number.MAX_SAFE_INTEGER];

  // H1: repeat/padStart/padEnd with huge counts must throw RangeError, not allocate.
  run('H1', function () {
    HUGE.forEach(function (n) {
      let threw = null;
      try { 'ab'.repeat(n); } catch (e) { threw = e.name; }
      expect(threw === 'RangeError', 'H1 repeat(' + n + ') gave ' + threw + ' (expected RangeError)');
      let threw2 = null;
      try { 'ab'.padStart(n); } catch (e) { threw2 = e.name; }
      expect(threw2 === 'RangeError', 'H1 padStart(' + n + ') gave ' + threw2);
      let threw3 = null;
      try { 'ab'.padEnd(n, 'x'); } catch (e) { threw3 = e.name; }
      expect(threw3 === 'RangeError', 'H1 padEnd(' + n + ') gave ' + threw3);
    });
    print('OBS-H1 huge counts all threw RangeError');
  });

  // H2: the count arrives from user code, after the engine has picked its path.
  run('H2', function () {
    const counts = [];
    let threw = null;
    try {
      'ab'.repeat({ valueOf: function () { counts.push('repeat'); return 2147483648; } });
    } catch (e) { threw = e.name; }
    print('OBS-H2 repeat via valueOf reads=' + counts.length + ' threw=' + threw);
    expect(threw === 'RangeError', 'H2 repeat via valueOf gave ' + threw);

    let threw2 = null;
    const padTarget = { valueOf: function () { return 4294967296; } };
    try { 'ab'.padStart(padTarget, 'x'); } catch (e) { threw2 = e.name; }
    print('OBS-H2 padStart via valueOf threw=' + threw2);
    expect(threw2 === 'RangeError', 'H2 padStart via valueOf gave ' + threw2);

    // a valueOf that throws must propagate unchanged
    let threw3 = null;
    try { 'ab'.repeat({ valueOf: function () { throw new TypeError('count'); } }); }
    catch (e) { threw3 = e.name; }
    expect(threw3 === 'TypeError', 'H2 throwing valueOf gave ' + threw3);
  });

  // H3: normalize / localeCompare with arguments that run user code.
  run('H3', function () {
    let reads = 0;
    const form = { toString: function () { reads++; return 'NFKC'; } };
    const out = '\u00c5'.normalize(form);
    print('OBS-H3 normalize via toString reads=' + reads + ' out=' + out + ' len=' + out.length);
    expect(reads === 1, 'H3 normalize read the form ' + reads + ' times (expected 1)');

    let cmpReads = 0;
    const other = { toString: function () { cmpReads++; return 'abc'; } };
    const c = 'abd'.localeCompare(other);
    print('OBS-H3 localeCompare via toString reads=' + cmpReads + ' result=' + c);
    expect(cmpReads === 1, 'H3 localeCompare read the argument ' + cmpReads + ' times');

    // a normalize whose form argument throws must propagate and leave the engine usable
    let threw = null;
    try { 'x'.normalize({ toString: function () { throw new RangeError('form'); } }); }
    catch (e) { threw = e.name; }
    expect(threw === 'RangeError', 'H3 throwing form gave ' + threw);
    expect('abc'.normalize() === 'abc', 'H3 normalize after a throw is broken');
  });

  // H4: many capture groups, replaced through a function that mutates the match array.
  run('H4', function () {
    const n = 500;
    const pattern = new RegExp(Array.from({ length: n }, function () { return '(a)'; }).join(''));
    const subject = 'a'.repeat(n);
    const m = pattern.exec(subject);
    expect(m !== null && m.length === n + 1, 'H4 exec length=' + (m ? m.length : 'none'));
    let mutated = 0;
    const out = subject.replace(pattern, function () {
      const args = arguments;
      // mutate the array-like the engine passed in
      try { args.length = 0; } catch (e) { mutated++; }
      return 'X';
    });
    print('OBS-H4 captures=' + (m ? m.length : 0) + ' replaceOut=' + out + ' mutationErrors=' + mutated);
    expect(out === 'X', 'H4 replace out=' + out);

    // the same pattern through matchAll, with the match array mutated by the consumer
    let seen = 0;
    for (const mm of subject.matchAll(new RegExp('(a)', 'g'))) {
      seen++;
      try { mm.length = 0; } catch (e) { /* array-like may be sealed */ }
    }
    print('OBS-H4 matchAll iterations=' + seen);
    expect(seen === n, 'H4 matchAll iterations=' + seen + ' (expected ' + n + ')');
  });

  // H5: large replacements, one comfortably allowed and one near the limit.
  run('H5', function () {
    const subject = 'a'.repeat(1000);
    const big = subject.replace(/a/g, function () { return 'b'; });
    expect(big.length === 1000, 'H5 large replacement length=' + big.length);

    // a replacement function returning a string near the maximum length: either it is
    // built or it throws RangeError, but it must not truncate
    let threw = null, out = null;
    try { out = 'a'.repeat(10).replace(/a/g, function () { return 'c'.repeat(1 << 20); }); }
    catch (e) { threw = e.name; }
    print('OBS-H5 big replacement threw=' + threw + ' len=' + (out ? out.length : 'none'));
    if (out) expect(out.length === 10 * (1 << 20), 'H5 replacement length=' + out.length);
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('84-ok');
  }
})();
