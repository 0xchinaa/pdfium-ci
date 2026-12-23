// 63-cand-string-substring.js
// Candidate probe: replacing String.prototype.substring must be seen by optimized code
// V8 reduces common String.prototype methods when the builtin is still the
// original one. If the reduction is not invalidated when the method is replaced on
// String.prototype, optimized code keeps calling the builtin and the patch is
// silently skipped, so user code that should run does not run.
// One patch per file on purpose: a protector invalidated once stays invalidated for
// the whole isolate, which would mask later cases.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-63-string-substring';

  function fast(s, arg) { return s.substring(0, arg); }

  // Warm up with the builtin in place so the optimizing tiers compile the shape.
  for (let i = 0; i < 50000; i++) fast('abcabc', 2);

  let bad = 0, first = '';
  if (fast('abcabc', 2) !== "ab") {
    bad++; first = ' pre-patch=' + fast('abcabc', 2) + ' want="ab"';
  }

  const original = Object.getOwnPropertyDescriptor(String.prototype, 'substring');
  String.prototype.substring = function () { return "ZZ"; };

  const after = fast('abcabc', 2);
  if (after !== "ZZ") {
    bad++; if (!first) first = ' post-patch=' + after + ' want="ZZ"';
  }

  // A function compiled after the patch must agree with the optimized one.
  function fresh(s, arg) { return s.substring(0, arg); }
  for (let i = 0; i < 50000; i++) fresh('abcabc', 2);
  if (fresh('abcabc', 2) !== "ZZ") {
    bad++; if (!first) first = ' fresh=' + fresh('abcabc', 2) + ' want="ZZ"';
  }

  if (original) { Object.defineProperty(String.prototype, 'substring', original); }
  else { delete String.prototype.substring; }
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
