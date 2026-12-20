// 00-smoke.js: harness sanity. Exercises baseline + optimizing tiers; must be clean.
function sum(a) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; }
function box(o) { return o.x + o.y; }
let arr = [1, 2, 3, 4, 5, 6, 7, 8];
let obj = { x: 1, y: 2 };
for (let i = 0; i < 50000; i++) { sum(arr); box(obj); }
%OptimizeFunctionOnNextCall(sum);
%OptimizeFunctionOnNextCall(box);
print("smoke: sum=" + sum(arr) + " box=" + box(obj));
print("smoke: ok");
