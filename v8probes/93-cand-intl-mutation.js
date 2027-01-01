// 93-cand-intl-mutation.js
// Candidate probe, first on the Intl surface, plus a discovery line for the d8 shell.
// Intl constructors and format methods read options through ordinary property access, so
// getters run user code between the engine's own steps, and several methods (ListFormat,
// formatRange) iterate an argument or an array. The length arithmetic in those paths is
// C++/ICU-facing, which is a different code shape from the JS builtins probed so far.
// Hypotheses:
//   H1  an options object whose getters change their answer on every read must produce a
//       formatter from one consistent set of options, never a half-applied mix, and never
//       a crash.
//   H2  a value whose valueOf mutates the options object mid-format: the format call must
//       use the formatter it already built.
//   H3  Intl.ListFormat over an array whose getter grows or shrinks it during iteration:
//       the iteration must terminate and reflect a consistent snapshot.
//   H4  Intl.Collator.compare on strings built from a deep cons rope and a flat copy of
//       the same bytes: both must compare identically.
//   H5  a valueOf that throws inside format must propagate and leave the formatter usable.
//   H6  a locale array with a getter that mutates the array during construction.
// Also prints which serialization-related globals the shell has, because probe 92 found
// neither structuredClone nor serialize/deserialize in the pinned d8.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-93-intl-mutation';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }
  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  print('OBS-globals serialize=' + typeof serialize + ' deserialize=' + typeof deserialize +
        ' structuredClone=' + typeof structuredClone + ' d8=' + typeof d8 +
        ' Intl=' + typeof Intl);

  if (typeof Intl !== 'object') { print('OBS-skip no Intl'); print('93-ok'); return; }

  // H1: options whose getters change answer on every read.
  run('H1', function () {
    let reads = 0;
    const options = {
      get minimumFractionDigits() { reads++; return reads % 3; },
      get maximumFractionDigits() { reads++; return 2 + (reads % 2); }
    };
    let nf = null, threw = null;
    try { nf = new Intl.NumberFormat('en-US', options); } catch (e) { threw = e.name; }
    const out = nf ? nf.format(1234.5678) : 'none';
    print('OBS-H1 reads=' + reads + ' threw=' + threw + ' out=' + out);
    expect(threw === null, 'H1 constructor threw ' + threw);
    expect(typeof out === 'string' && out.length > 0, 'H1 format returned ' + out);
  });

  // H2: a value whose valueOf mutates the options object mid-format.
  run('H2', function () {
    const options = { style: 'decimal' };
    const nf = new Intl.NumberFormat('en-US', options);
    const before = nf.format(42);
    const value = { valueOf: function () { options.style = 'percent'; options.maximumFractionDigits = 0; return 0.25; } };
    let out = null, threw = null;
    try { out = nf.format(value); } catch (e) { threw = e.name; }
    const after = nf.format(42);
    print('OBS-H2 threw=' + threw + ' before=' + before + ' out=' + out + ' after=' + after);
    expect(threw === null, 'H2 format threw ' + threw);
    expect(before === after, 'H2 formatter changed under a valueOf: ' + before + ' -> ' + after);
  });

  // H3: ListFormat over an array that a getter grows during iteration.
  run('H3', function () {
    const items = ['a', 'b', 'c'];
    let calls = 0;
    Object.defineProperty(items, 1, {
      get: function () { calls++; for (let i = 0; i < 50; i++) items.push('x'); return 'b'; },
      configurable: true
    });
    const lf = new Intl.ListFormat('en-US', { type: 'conjunction' });
    let out = null, threw = null;
    try { out = lf.format(items); } catch (e) { threw = e.name; }
    print('OBS-H3 threw=' + threw + ' calls=' + calls + ' sourceLen=' + items.length +
          ' out=' + (out ? out.slice(0, 60) : 'none'));
    expect(threw === null, 'H3 ListFormat threw ' + threw);
    expect(typeof out === 'string', 'H3 ListFormat output is not a string');
  });

  // H4: Collator on a cons rope versus the flattened copy.
  run('H4', function () {
    let s = 'a';
    for (let i = 0; i < 2000; i++) s = s + 'b';
    const flat = s.split('').join('');
    const coll = new Intl.Collator('en-US');
    const a = coll.compare(s, flat);
    const b = coll.compare(flat, s);
    print('OBS-H4 compareRopeFlat=' + a + ' compareFlatRope=' + b + ' len=' + s.length);
    expect(a === 0 && b === 0, 'H4 rope and flat compare differ: ' + a + ',' + b);
  });

  // H5: a valueOf that throws inside format.
  run('H5', function () {
    const nf = new Intl.NumberFormat('en-US');
    let threw = null;
    try { nf.format({ valueOf: function () { throw new RangeError('value'); } }); }
    catch (e) { threw = e.name; }
    const after = nf.format(7);
    print('OBS-H5 threw=' + threw + ' after=' + after);
    expect(threw === 'RangeError', 'H5 throwing valueOf gave ' + threw);
    expect(after === '7', 'H5 formatter broken after a throw: ' + after);
  });

  // H6: a locale array with a getter that mutates it during construction.
  run('H6', function () {
    const locales = ['en-US', 'de-DE'];
    let reads = 0;
    Object.defineProperty(locales, 0, {
      get: function () { reads++; locales.push('fr-FR'); return 'en-US'; },
      configurable: true
    });
    let nf = null, threw = null;
    try { nf = new Intl.NumberFormat(locales); } catch (e) { threw = e.name; }
    const out = nf ? nf.format(1.5) : 'none';
    print('OBS-H6 reads=' + reads + ' threw=' + threw + ' out=' + out +
          ' resolved=' + (nf ? nf.resolvedOptions().locale : 'none'));
    expect(threw === null, 'H6 constructor threw ' + threw);
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('93-ok');
  }
})();
