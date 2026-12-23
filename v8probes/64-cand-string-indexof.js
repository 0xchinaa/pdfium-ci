// 64-cand-string-indexof.js
// Candidate probe: replacing String.prototype.indexOf must be seen by optimized code
// V8 reduces common String.prototype methods when the builtin is still the
// original one. If the reduction is not invalidated when the method is replaced on
// String.prototype, optimized code keeps calling the builtin and the patch is
// silently skipped, so user code that should run does not run.
// One patch per file on purpose: a protector invalidated once stays invalidated for
// the whole isolate, which would mask later cases.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-64-string-indexof';

  function fast(s, arg) { return s.indexOf("b", arg); }

  // Warm up with the builtin in place so the optimizing tiers compile the shape.
  for (let i = 0; i < 50000; i++) fast('abcabc', 0);

  let bad = 0, first = '';
  if (fast('abcabc', 0) !== 1) {
    bad++; first = ' pre-patch=' + fast('abcabc', 0) + ' want=1';
  }

  const original = Object.getOwnPropertyDescriptor(String.prototype, 'indexOf');
  String.prototype.indexOf = function () { return -42; };

  const after = fast('abcabc', 0);
  if (after !== -42) {
    bad++; if (!first) first = ' post-patch=' + after + ' want=-42';
  }

  // A function compiled after the patch must agree with the optimized one.
  function fresh(s, arg) { return s.indexOf("b", arg); }
  for (let i = 0; i < 50000; i++) fresh('abcabc', 0);
  if (fresh('abcabc', 0) !== -42) {
    bad++; if (!first) first = ' fresh=' + fresh('abcabc', 0) + ' want=-42';
  }

  if (original) { Object.defineProperty(String.prototype, 'indexOf', original); }
  else { delete String.prototype.indexOf; }
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
