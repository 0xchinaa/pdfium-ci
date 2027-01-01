// 94-cand-intl-range-segment.js
// Candidate probe, second on the Intl surface: the methods that take two values or walk
// a string, where user code can run between the engine's own length or state reads.
// Hypotheses:
//   H1  DateTimeFormat.formatRange with values whose valueOf mutates the formatter's own
//       options mid-call: the formatter must keep the settings it was built with.
//   H2  PluralRules.select with a valueOf that throws, then a working call: the throw must
//       propagate and leave the rules usable.
//   H3  Segmenter.segment over a string built from a deep cons rope must produce the same
//       segments as the flattened copy of the same bytes.
//   H4  RelativeTimeFormat with an options object whose getters change answer on every
//       read: construction must succeed with one consistent set of options.
//   H5  Intl.supportedValuesOf with an argument whose toString mutates a shared array.
//   H6  discovery: list the shell's d8 object properties, because the pinned d8 has no
//       structuredClone and no serialize global and probe 92 therefore skips there.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-94-intl-range-segment';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }
  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  // H6 first: the discovery line, so it is in the log even if something else fails.
  run('H6', function () {
    let names = 'none';
    try {
      if (typeof d8 === 'object' && d8 !== null) names = Object.getOwnPropertyNames(d8).join(',');
    } catch (e) { names = 'threw:' + e.name; }
    print('OBS-H6 d8props=' + names);
  });

  if (typeof Intl !== 'object') { print('OBS-skip no Intl'); print('94-ok'); return; }

  // H1: formatRange with a valueOf that mutates the formatter's options object.
  run('H1', function () {
    if (typeof Intl.DateTimeFormat.prototype.formatRange !== 'function') {
      print('OBS-H1 skipped: no formatRange'); return;
    }
    const options = { year: 'numeric', month: '2-digit', day: '2-digit' };
    const dtf = new Intl.DateTimeFormat('en-US', options);
    const before = dtf.format(new Date(Date.UTC(2027, 0, 1)));
    const mutator = {
      valueOf: function () {
        options.year = '2-digit';
        options.timeZone = 'UTC';
        return Date.UTC(2027, 0, 1);
      }
    };
    const plain = { valueOf: function () { return Date.UTC(2027, 0, 3); } };
    let out = null, threw = null;
    try { out = dtf.formatRange(mutator, plain); } catch (e) { threw = e.name; }
    const after = dtf.format(new Date(Date.UTC(2027, 0, 1)));
    print('OBS-H1 threw=' + threw + ' before=' + before + ' range=' + out + ' after=' + after);
    expect(threw === null || threw === 'RangeError' || threw === 'TypeError',
           'H1 unexpected throw ' + threw);
    expect(before === after, 'H1 formatter changed under a valueOf: ' + before + ' -> ' + after);
  });

  // H2: PluralRules.select with a throwing valueOf, then a working call.
  run('H2', function () {
    const pr = new Intl.PluralRules('en-US');
    let threw = null;
    try { pr.select({ valueOf: function () { throw new RangeError('n'); } }); }
    catch (e) { threw = e.name; }
    const after = pr.select(2);
    print('OBS-H2 threw=' + threw + ' after=' + after);
    expect(threw === 'RangeError', 'H2 throwing valueOf gave ' + threw);
    expect(after === 'other', 'H2 select after a throw gave ' + after);
  });

  // H3: Segmenter on a cons rope against the flattened copy.
  run('H3', function () {
    const Seg = Intl.Segmenter;
    if (typeof Seg !== 'function') { print('OBS-H3 skipped: no Segmenter'); return; }
    let s = 'word ';
    for (let i = 0; i < 500; i++) s = s + 'ab ';
    const flat = s.split('').join('');
    const seg = new Seg('en-US', { granularity: 'word' });
    const a = Array.from(seg.segment(s), function (x) { return x.segment; });
    const b = Array.from(seg.segment(flat), function (x) { return x.segment; });
    print('OBS-H3 ropeSegments=' + a.length + ' flatSegments=' + b.length +
          ' len=' + s.length + ' same=' + (a.join('|') === b.join('|')));
    expect(a.length === b.length, 'H3 segment counts differ: ' + a.length + ' vs ' + b.length);
    expect(a.join('|') === b.join('|'), 'H3 segment text differs between rope and flat');
  });

  // H4: RelativeTimeFormat with getters that change answer on every read.
  run('H4', function () {
    let reads = 0;
    const options = {
      get numeric() { reads++; return reads % 2 ? 'always' : 'auto'; },
      get style() { reads++; return reads % 2 ? 'long' : 'short'; }
    };
    let rtf = null, threw = null;
    try { rtf = new Intl.RelativeTimeFormat('en-US', options); } catch (e) { threw = e.name; }
    const out = rtf ? rtf.format(-3, 'day') : 'none';
    print('OBS-H4 reads=' + reads + ' threw=' + threw + ' out=' + out);
    expect(threw === null, 'H4 constructor threw ' + threw);
    expect(typeof out === 'string' && out.length > 0, 'H4 format returned ' + out);
  });

  // H5: supportedValuesOf with an argument whose toString mutates a shared array.
  run('H5', function () {
    if (typeof Intl.supportedValuesOf !== 'function') { print('OBS-H5 skipped: no supportedValuesOf'); return; }
    const shared = ['calendar'];
    let calls = 0;
    const key = { toString: function () { calls++; shared.push('numbers'); return 'calendar'; } };
    let out = null, threw = null;
    try { out = Intl.supportedValuesOf(key); } catch (e) { threw = e.name; }
    print('OBS-H5 threw=' + threw + ' calls=' + calls + ' resultLen=' + (out ? out.length : 'none') +
          ' sharedLen=' + shared.length);
    expect(threw === null, 'H5 supportedValuesOf threw ' + threw);
    expect(Array.isArray(out) && out.length > 0, 'H5 result is not a non-empty array');
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('94-ok');
  }
})();
