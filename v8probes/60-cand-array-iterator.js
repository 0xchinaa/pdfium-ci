// 60-cand-array-iterator.js
// Candidate probe: array spread and for-of are reduced under the
// ArrayIteratorProtector, which is invalidated when Array.prototype[Symbol.iterator]
// or the iterator prototype's next is replaced. After that replacement, spread and
// for-of must call the new iterator. If the protector is not invalidated by this
// path, optimized code keeps walking the elements directly and ignores the patch.
// One mutation path per file on purpose: the protector is per-isolate.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-60-array-iterator';

  function spread(a) { return [...a]; }
  function forOfSum(a) { let s = 0; for (const v of a) s += v; return s; }

  const src = [1, 2, 3];

  for (let i = 0; i < 50000; i++) { spread(src); forOfSum(src); }

  let bad = 0, first = '';
  if (spread(src).join(',') !== '1,2,3') { bad++; first = ' pre-mutation spread=' + spread(src).join(','); }
  if (forOfSum(src) !== 6) { bad++; if (!first) first = ' pre-mutation forOf=' + forOfSum(src); }

  // Replace Array.prototype[Symbol.iterator] with an iterator that yields 100 twice.
  const original = Object.getOwnPropertyDescriptor(Array.prototype, Symbol.iterator);
  Object.defineProperty(Array.prototype, Symbol.iterator, {
    value: function () {
      let n = 0;
      return {
        next: function () { return n++ < 2 ? { value: 100, done: false } : { value: undefined, done: true }; },
        [Symbol.iterator]: function () { return this; }
      };
    },
    writable: true,
    enumerable: false,
    configurable: true
  });

  const after = spread(src);
  if (after.join(',') !== '100,100') { bad++; if (!first) first = ' post-mutation spread=' + after.join(',') + ' want=100,100'; }
  const sumAfter = forOfSum(src);
  if (sumAfter !== 200) { bad++; if (!first) first = ' post-mutation forOf=' + sumAfter + ' want=200'; }

  // A function compiled after the mutation must agree with the optimized one.
  function freshSpread(a) { return [...a]; }
  for (let i = 0; i < 50000; i++) freshSpread(src);
  if (freshSpread(src).join(',') !== '100,100') { bad++; if (!first) first = ' fresh spread=' + freshSpread(src).join(','); }

  // forEach / map / filter must also go through the patched iterator? They are
  // indexed builtins, not iterator consumers, so they must be unaffected. This
  // checks the other direction: an over-eager invalidation is not a bug we are
  // looking for, but a wrong value here would mean the patch leaked somewhere.
  const mapped = src.map(function (v) { return v * 2; });
  if (mapped.join(',') !== '2,4,6') { bad++; if (!first) first = ' map after patch=' + mapped.join(','); }

  Object.defineProperty(Array.prototype, Symbol.iterator, original);
  if (bad) print(ID + ' mismatches=' + bad + first);
})();
