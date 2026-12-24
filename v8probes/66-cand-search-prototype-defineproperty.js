// 66-cand-search-prototype-defineproperty.js
// Candidate probe: includes/indexOf/lastIndexOf must see an index defined on Array.prototype after warmup
// The search builtins walk a holey array with HasProperty per index, so an index
// that appears on Array.prototype turns a hole into a real value for indexOf,
// lastIndexOf and includes. V8 reduces these builtins under the no-elements
// protector; if the protector is not invalidated by this path, the reduced code
// keeps treating the hole as absent and misses the value.
// One mutation path per file on purpose: the protector is per-isolate.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-66-search-prototype-defineproperty';

  const holey = [1, , 3];   // hole at index 1

  function inc(a, v) { return a.includes(v); }
  function idx(a, v) { return a.indexOf(v); }
  function lastIdx(a, v) { return a.lastIndexOf(v); }

  for (let i = 0; i < 50000; i++) { inc(holey, 42); idx(holey, 42); lastIdx(holey, 42); }

  let bad = 0, first = '';
  if (inc(holey, 42) !== false) { bad++; first = ' pre includes=' + inc(holey, 42) + ' want=false'; }
  if (idx(holey, 42) !== -1) { bad++; if (!first) first = ' pre indexOf=' + idx(holey, 42) + ' want=-1'; }
  if (lastIdx(holey, 42) !== -1) { bad++; if (!first) first = ' pre lastIndexOf=' + lastIdx(holey, 42) + ' want=-1'; }

  Object.defineProperty(Array.prototype, '1', { value: 42, writable: true, enumerable: true, configurable: true });

  const i2 = inc(holey, 42), x2 = idx(holey, 42), l2 = lastIdx(holey, 42);
  if (i2 !== true) { bad++; if (!first) first = ' post includes=' + i2 + ' want=true'; }
  if (x2 !== 1) { bad++; if (!first) first = ' post indexOf=' + x2 + ' want=1'; }
  if (l2 !== 1) { bad++; if (!first) first = ' post lastIndexOf=' + l2 + ' want=1'; }

  // A function compiled after the mutation must agree with the optimized one.
  function freshInc(a, v) { return a.includes(v); }
  for (let i = 0; i < 50000; i++) freshInc(holey, 42);
  if (freshInc(holey, 42) !== true) { bad++; if (!first) first = ' fresh includes=' + freshInc(holey, 42) + ' want=true'; }

  delete Array.prototype[1];
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
