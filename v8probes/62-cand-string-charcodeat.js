// 62-cand-string-charcodeat.js
// Candidate probe: replacing String.prototype.charCodeAt must be seen by optimized code
// V8 reduces common String.prototype methods when the builtin is still the
// original one. If the reduction is not invalidated when the method is replaced on
// String.prototype, optimized code keeps calling the builtin and the patch is
// silently skipped, so user code that should run does not run.
// One patch per file on purpose: a protector invalidated once stays invalidated for
// the whole isolate, which would mask later cases.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-62-string-charcodeat';

  function fast(s, arg) { return s.charCodeAt(arg); }

  // Warm up with the builtin in place so the optimizing tiers compile the shape.
  for (let i = 0; i < 50000; i++) fast('abcabc', 1);

  let bad = 0, first = '';
  if (fast('abcabc', 1) !== 98) {
    bad++; first = ' pre-patch=' + fast('abcabc', 1) + ' want=98';
  }

  const original = Object.getOwnPropertyDescriptor(String.prototype, 'charCodeAt');
  String.prototype.charCodeAt = function () { return 999; };

  const after = fast('abcabc', 1);
  if (after !== 999) {
    bad++; if (!first) first = ' post-patch=' + after + ' want=999';
  }

  // A function compiled after the patch must agree with the optimized one.
  function fresh(s, arg) { return s.charCodeAt(arg); }
  for (let i = 0; i < 50000; i++) fresh('abcabc', 1);
  if (fresh('abcabc', 1) !== 999) {
    bad++; if (!first) first = ' fresh=' + fresh('abcabc', 1) + ' want=999';
  }

  if (original) { Object.defineProperty(String.prototype, 'charCodeAt', original); }
  else { delete String.prototype.charCodeAt; }
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
