// 11-canary-592586831-natural.js
// Reachability probe, no flags at all: the same shape as 10-canary-592586831
// (V8 bug 592586831 / 593323114, fixed upstream as 4dc213be / M160 7cd33f2b) but
// driven only by ordinary warmup, so nothing here depends on a debug-only API.
// If this reproduces at the Stable pin, the class is reachable from plain JS in a
// configuration Chrome actually runs, which is the standard the line holds itself to.
//
// Sequence follows test/mjsunit/compiler/regress-592586831.js exactly: the last
// f() call before the size() check is the one with hole=false, which leaves
// channel.parcel undefined; nothing resets parcel in between. (An earlier version
// of this probe reset parcel to the typed array and then expected undefined - that
// was the probe's bug, not V8's, and it printed 2000/2000 false mismatches.)
// No flags line on purpose: this probe must run in the default configuration.

let ta = {};
let tb = {};
const owner = {x: 1.5, v: 1};

class Guard extends null {
  constructor(value) { return value; }
}

async function dead(a, b, skip) {
  if (skip) return;
  new Guard(a);
  with (b) {
    for (;;) {
      if (1 === 2) continue;
      {
        let y = this.x;
        await 0;
        let z = (y - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1) < 2147483647 ? y : (this.v & 1);
        return z - 2147483648;
        function capture() { return y; }
      }
    }
  }
}

function f(v, branch, out, port, skip, hole, callback, spin) {
  let box = {t: 1e11};
  let t;
  while (true) {
    t = box.t - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 -
        1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1 - 1;
    if (!spin) break;
    while (t) {}
  }
  let x = v & 0x7fffffff;
  let a = t ? x : ta;
  let c = t ? x : tb;
  if (branch) return dead.call(owner, a, c, skip);

  let z = x - 2147483648;
  let value;
  switch (hole) {
    default: value = z + 134217728; break;
    case true: let checked = owner;
    case false: value = checked;
  }
  if (port) return port(callback, value, undefined, skip);
  out.parcel = value;
  return z + 2147483647;
}

function noop(a, b) { return b; }
function noopOther(a, b) { return b; }
const ports = [noop, noopOther];
const view = new Uint32Array(128);
const channel = {parcel: view};
channel.parcel = {};
channel.parcel = view;

function size(holder) { return holder.parcel.length; }

async function run() {
  // Warmup: enough iterations that Maglev and then TurboFan tier up on their own.
  for (let i = 0; i < 3000; i++) {
    owner.x = i % 2 ? i + 0.5 : 3e9;
    await dead.call(owner, ta, tb, false);
    ports[i & 1](0, owner, 0, false);
    f(2147483647, true, 0, 0, true);
    f(-2147483648, false, 0, ports[i & 1], true);
    size(channel);
    f(2147483647, false, channel, 0, false, true);
    channel.parcel = view;
  }

  let bad = 0;
  for (let i = 0; i < 2000; i++) {
    // Upstream order: the observed value, then the f() call that leaves parcel
    // undefined, then the size() read. No reset of parcel before the read.
    const observed = f(2147483647, false, channel, 0, false, true);
    if (observed !== 2147483646) {
      bad++;
      if (bad === 1) print("natural: observed=" + observed + " expected=2147483646");
    }
    f(0x7f000000, false, channel, 0, false);
    const sz = size(channel);
    if (sz !== undefined) {
      bad++;
      if (bad === 1) print("natural: size=" + sz + " expected=undefined");
    }
    channel.parcel = view;
  }
  if (bad) print("NATURAL-MISCOMPILE count=" + bad);
  print("natural: done bad=" + bad);
}

run().catch(e => print("natural: threw " + e));
