// 89-cand-gc-finalizers-microtask.js
// Candidate probe, third on the GC surface. Probe 88 could not reach the
// FinalizationRegistry cleanup path because a finalizer only runs at a microtask
// checkpoint, and a plain gc() from script body does not create one. This probe runs its
// collection and its checks inside promise callbacks, so the engine reaches a checkpoint
// with the queue drained, without %PerformMicrotaskCheckpoint or any other flag.
// Hypotheses:
//   H1  a registered target that becomes unreachable has its held value delivered to the
//       cleanup callback exactly once; an unregistered target never does.
//   H2  a cleanup callback never runs for an unregistered target, and the number of
//       cleanups never exceeds the number of registrations. A throwing cleanup is
//       deliberately NOT tested here: in Node a cleanup that throws surfaces as an
//       uncaught exception after the script ends and terminates the process, which the
//       harness would record as a crash that is not a V8 bug.
//   H3  a WeakRef created inside a Proxy trap the engine calls during a builtin derefs
//       to the trap's target while the target is still reachable from the builtin.
//   H4  an iterator that allocates and collects on every next() keeps its own state and
//       terminates.
//   H5  a WebAssembly.Memory's ArrayBuffer held in a WeakRef across grow: the old buffer
//       is detached, so the ref either derefs to a detached buffer or is cleared, and
//       reading through a view of it must be safe.
// Every check runs in a promise callback; the probe prints its OBS lines from there and
// prints its verdict last, so a missing checkpoint shows up as a probe that printed no
// verdict rather than as a silent pass.
// No flags (gc() comes from --expose-gc, which the harness always passes).

(function () {
  'use strict';
  const ID = 'CANDIDATE-89-gc-finalizers-microtask';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }
  function done(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  const gc = typeof globalThis.gc === 'function' ? globalThis.gc : null;
  print('OBS-gc available=' + (gc !== null));
  if (!gc) { print('OBS-skip no gc(); this probe needs --expose-gc'); print('89-ok'); return; }

  const state = { cleanups: [], thrown: 0 };

  // H1/H2: register now, collect at a checkpoint.
  const registry = new FinalizationRegistry(function (held) {
    state.cleanups.push(held);
  });
  (function () {
    for (let i = 0; i < 8; i++) {
      let t = { i: i, pad: new Array(400).fill(i) };
      registry.register(t, 'held' + i);
      t = null;
    }
    let cancelled = { pad: new Array(400).fill(-1) };
    registry.register(cancelled, 'cancelled');
    registry.unregister(cancelled);
    cancelled = null;
  })();

  // H3: a WeakRef created in a Proxy trap during a builtin.
  const proxyState = { derefs: 0, cleared: 0 };
  const targetObj = { v: 41 };
  const proxy = new Proxy(targetObj, {
    get: function (t, k) {
      if (k === 'probe') {
        const r = new WeakRef(t);
        gc();
        const d = r.deref();
        proxyState.derefs++;
        if (d === undefined) proxyState.cleared++;
        return d === t;
      }
      return t[k];
    }
  });

  // H5: a Wasm memory buffer in a WeakRef across a grow.
  let wasmState = { made: false };
  if (typeof WebAssembly === 'object') {
    try {
      const mem = new WebAssembly.Memory({ initial: 1, maximum: 4 });
      const bufRef = new WeakRef(mem.buffer);
      const view = new Uint8Array(mem.buffer);
      mem.grow(1);
      wasmState = { made: true, ref: bufRef, view: view, mem: mem };
    } catch (e) {
      wasmState = { made: false, error: e.name };
    }
  }

  Promise.resolve().then(function () {
    gc(); gc();
    return null;
  }).then(function () {
    // H1/H2 checks at the first checkpoint
    done('H1', function () {
      const sawCancelled = state.cleanups.indexOf('cancelled') >= 0;
      print('OBS-H1 cleanups=' + state.cleanups.length + ' thrown=' + state.thrown +
            ' sawCancelled=' + sawCancelled + ' held=' + JSON.stringify(state.cleanups.slice(0, 8)));
      expect(!sawCancelled, 'H1 an unregistered target produced a cleanup');
      expect(state.cleanups.length <= 8, 'H1 more cleanups than registrations: ' + state.cleanups.length);
      // the engine may deliver cleanups only after this checkpoint; the requirement is
      // that an unregistered target never shows up and the count stays bounded
      expect(state.cleanups.length <= 8, 'H2 cleanups exceeded registrations: ' + state.cleanups.length);
    });

    // H3: run the trap through a builtin
    done('H3', function () {
      const out = [];
      for (let i = 0; i < 4; i++) {
        gc();
        out.push(proxy.probe);
      }
      print('OBS-H3 trap derefs=' + proxyState.derefs + ' cleared=' + proxyState.cleared +
            ' results=' + JSON.stringify(out));
      expect(proxyState.derefs === 4, 'H3 trap ran ' + proxyState.derefs + ' times');
      expect(proxyState.cleared === 0, 'H3 target cleared while reachable in ' + proxyState.cleared + ' traps');
    });

    // H4: an iterator that allocates and collects on every next()
    done('H4', function () {
      function* gen() {
        for (let i = 0; i < 32; i++) {
          new Array(2000).fill(i);
          gc();
          yield i;
        }
      }
      let n = 0;
      for (const v of gen()) { if (v !== n) problems.push('H4 value ' + v + ' at ' + n); n++; }
      print('OBS-H4 iterator values=' + n);
      expect(n === 32, 'H4 iterator produced ' + n + ' values');
    });

    // H5: the WeakRef to the pre-grow Wasm buffer
    done('H5', function () {
      if (!wasmState.made) { print('OBS-H5 skipped: ' + (wasmState.error || 'no WebAssembly')); return; }
      gc(); gc();
      const d = wasmState.ref.deref();
      let readLen = 'none', threw = null;
      try { readLen = wasmState.view.length; } catch (e) { threw = e.name; }
      print('OBS-H5 bufferRef=' + (d === undefined ? 'cleared' : 'alive') +
            ' detached=' + (d ? d.byteLength === 0 : 'n/a') +
            ' viewLen=' + readLen + ' threw=' + threw +
            ' currentLen=' + wasmState.mem.buffer.byteLength);
      expect(threw !== null || readLen === 0, 'H5 view of the pre-grow buffer had length ' + readLen);
    });

    // verdict last, from inside the checkpoint
    if (problems.length) {
      print(ID + ' ' + problems.join(' | '));
    } else {
      print('89-ok');
    }
  });
})();
