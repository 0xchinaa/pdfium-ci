// Flags: --allow-natives-syntax
// 30-candidate-forinnext-filter.js
// HYPOTHESIS probe, not a finding. Target: JSTypedLowering::ReduceJSForInNext
// (src/compiler/js-typed-lowering.cc:2252, generic path from 2303) morphs the
// node into a Phi at line 2359 while the node keeps its original type. The Phi's
// inputs are Type::String() (enum-cache key, access-builder.cc:1472) and
// String|Undefined (ForInFilter result, set explicitly at line 2339), so an input
// can be Undefined where the node's type may not admit it. That is the same shape
// as bug 592586831 in ReduceJSToObject, which the M160 fix 7cd33f2b addressed with
// a TypeGuard on the true arm.
// What would count: the key consumed as a string after the filter path returns
// undefined, producing a wrong value, a CHECK, or an ASAN fault on the pinned build.
// Clean on both revisions means the hypothesis is wrong and this file gets dropped.

function useKeyAsString(o) {
  let n = 0;
  for (const k in o) {
    // String-only operations on the key. If the filter path can hand back
    // undefined here, these reads are on the wrong object.
    n += k.length;
    n += k.charCodeAt(0) & 1;
    n += k.indexOf('z') + 1;
  }
  return n;
}

%PrepareFunctionForOptimization(useKeyAsString);

// Warm up on a plain object so the enum-cache fast path is learned.
const warm = {a: 1, b: 2, c: 3, d: 4};
for (let i = 0; i < 20000; i++) useKeyAsString(warm);

// Now force the generic filter path: delete a property mid-iteration so the
// receiver's map no longer matches the cached type.
function churn() {
  const o = {aa: 1, bb: 2, cc: 3, dd: 4, ee: 5};
  let acc = 0;
  let first = true;
  for (const k in o) {
    if (first) { first = false; delete o.cc; }
    acc += k.length;
  }
  return acc;
}

%OptimizeFunctionOnNextCall(useKeyAsString);
let total = 0;
for (let i = 0; i < 2000; i++) {
  total += churn();
  total += useKeyAsString(churn === null ? {} : {aa: 1, bb: 2});
}
print("candidate: total=" + total);
print("candidate: done");
