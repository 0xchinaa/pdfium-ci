// 85-cand-wasm-grow-stale-view.js
// Candidate probe, first on the Wasm-to-JS boundary.
// WebAssembly.Memory.prototype.grow replaces the memory's buffer: the old ArrayBuffer
// is detached and its store freed. Every view taken before the grow is stale, and any
// path that keeps a data pointer across the grow - a JS typed-array view, a DataView, or
// Wasm's own load/store base - is a use-after-free if it is not re-checked.
// Hypotheses:
//   H1  a JS Uint8Array over memory.buffer taken before a grow that happens inside an
//       imported JS function: the view must be detached afterwards, reads through it
//       must be undefined and writes must not reach the new store.
//   H2  a DataView over the old buffer must throw on access rather than read freed
//       memory.
//   H3  Wasm's own store instructions in the same loop, after the grow, must land in
//       the new buffer at the right offsets (the loop writes 0xAB at 8*(k+1)).
//   H4  a shared memory grown with Atomics: no detach, and Atomics still works on the
//       old view.
// The module is built by hand (no toolchain on the runner): one imported function, one
// exported function, one memory.
// No flags.

(function () {
  'use strict';
  const ID = 'CANDIDATE-85-wasm-grow-stale-view';
  const problems = [];

  function expect(cond, msg) { if (!cond) problems.push(msg); }

  function run(tag, fn) {
    try { fn(); } catch (e) { expect(false, tag + ' threw ' + e.name + ': ' + e.message); }
  }

  if (typeof WebAssembly !== 'object') {
    print('OBS-skip no WebAssembly');
    print('85-ok');
    return;
  }

  // ---- minimal wasm encoder -------------------------------------------------------
  function u32(n) {
    const out = [];
    do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; out.push(b); } while (n);
    return out;
  }
  function i32s(n) {                       // signed LEB128, enough for the constants here
    const out = [];
    let more = true;
    while (more) {
      let b = n & 0x7f;
      n >>= 7;
      if ((n === 0 && (b & 0x40) === 0) || (n === -1 && (b & 0x40) !== 0)) more = false;
      else b |= 0x80;
      out.push(b & 0xff);
    }
    return out;
  }
  function iconst(n) { return [0x41].concat(i32s(n)); }   // i32.const needs its opcode
  function str(s) {
    const bytes = Array.from(s).map(function (c) { return c.charCodeAt(0); });
    return u32(bytes.length).concat(bytes);
  }
  function vec(items) { return u32(items.length).concat([].concat.apply([], items)); }
  function section(id, body) { return [id].concat(u32(body.length), body); }

  function buildModule() {
    const magic = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
    const typeSec = section(1, vec([
      [0x60].concat(vec([]), vec([])),                        // () -> ()
      [0x60].concat(vec([[0x7f]]), vec([[0x7f]]))             // (i32) -> (i32)
    ]));
    const importSec = section(2, vec([
      str('env').concat(str('grow'), [0x00].concat(u32(0)))   // func, type 0
    ]));
    const funcSec = section(3, vec([u32(1)]));                // one function of type 1
    const memSec = section(5, vec([[0x01].concat(u32(1), u32(100))]));  // min 1, max 100
    const exportSec = section(7, vec([
      str('run').concat([0x00].concat(u32(1))),
      str('mem').concat([0x02].concat(u32(0)))
    ]));
    const body = [].concat(
      vec([[0x01, 0x7f]]),                                    // one i32 local
      iconst(0).concat([0x21, 0x01]),                         // i32.const 0; local.set 1
      [0x02, 0x40],                                           // block
      [0x03, 0x40],                                           // loop
      [0x20, 0x01, 0x20, 0x00, 0x4e, 0x0d, 0x01],             // local.get 1; local.get 0; ge_s; br_if 1
      [0x20, 0x01].concat(iconst(2), [0x46, 0x04, 0x40]),     // if (k == 2)
      [0x10, 0x00],                                           // call grow
      [0x0b],                                                 // end if
      [0x20, 0x01].concat(iconst(1), [0x6a]).concat(iconst(8), [0x6c]),  // (k+1)*8
      iconst(0xab), [0x3a, 0x00, 0x00],                       // i32.const 0xab; i32.store8
      [0x20, 0x01].concat(iconst(1), [0x6a, 0x21, 0x01]),     // k+1; local.set 1
      [0x0c, 0x00],                                           // br 0
      [0x0b, 0x0b],                                           // end loop, end block
      [0x20, 0x01, 0x0b]                                      // local.get 1; end
    );
    const codeSec = section(10, vec([u32(body.length).concat(body)]));
    return new Uint8Array(magic.concat(typeSec, importSec, funcSec, memSec, exportSec, codeSec));
  }

  // H1/H2/H3: one module, one grow from inside the imported function.
  run('H1-H3', function () {
    const bytes = buildModule();
    let memory = null;
    const growCalls = [];
    const imports = {
      env: {
        grow: function () {
          growCalls.push(memory.buffer.byteLength);
          memory.grow(1);
        }
      }
    };
    const mod = new WebAssembly.Module(bytes);
    const inst = new WebAssembly.Instance(mod, imports);
    memory = inst.exports.mem;

    const oldView = new Uint8Array(memory.buffer);
    const oldDv = new DataView(memory.buffer);
    const beforeBytes = memory.buffer.byteLength;
    oldView[0] = 0x11;                        // write through the pre-grow view
    const returned = inst.exports.run(16);
    const afterBytes = memory.buffer.byteLength;
    const newView = new Uint8Array(memory.buffer);

    // H1: the old view must be detached, reads undefined, writes inert
    let oldRead = 'none', oldWrite = 'none';
    try { oldRead = oldView[0]; } catch (e) { oldRead = 'threw:' + e.name; }
    try { oldView[16] = 0x99; oldWrite = 'ok'; } catch (e) { oldWrite = 'threw:' + e.name; }
    let leaked = -1;
    for (let i = 0; i < newView.length; i++) if (newView[i] === 0x99) { leaked = i; break; }

    // H2: DataView over the old buffer
    let dvRead = 'none';
    try { dvRead = oldDv.getUint8(0); } catch (e) { dvRead = 'threw:' + e.name; }

    // H3: Wasm's own stores after the grow must be in the new buffer at 8*(k+1)
    const marks = [];
    for (let k = 0; k < 16; k++) marks.push(newView[8 * (k + 1)]);
    const allMarks = marks.every(function (b) { return b === 0xab; });

    print('OBS-H1 grow calls=' + growCalls.length + ' before=' + beforeBytes + ' after=' + afterBytes +
          ' oldLen=' + oldView.length + ' oldRead=' + oldRead + ' oldWrite=' + oldWrite +
          ' leaked=' + leaked);
    print('OBS-H2 old DataView read=' + dvRead);
    print('OBS-H3 run returned=' + returned + ' marksAllAb=' + allMarks +
          ' first=' + marks[0] + ' last=' + marks[15] + ' newLen=' + newView.length);

    expect(growCalls.length === 1, 'H1 grow called ' + growCalls.length + ' times');
    expect(afterBytes === beforeBytes * 2, 'H1 memory did not grow: ' + beforeBytes + ' -> ' + afterBytes);
    expect(oldView.length === 0, 'H1 old view length=' + oldView.length + ' (expected 0, detached)');
    expect(oldRead === undefined || oldRead === 'none', 'H1 read through detached view gave ' + oldRead);
    expect(leaked === -1, 'H1 write through the stale view reached the new store at ' + leaked);
    expect(dvRead === 'none' || String(dvRead).indexOf('threw') === 0,
           'H2 stale DataView read returned ' + dvRead);
    expect(allMarks, 'H3 Wasm stores after the grow are not all in the new buffer: ' + marks.join(','));
    expect(returned === 16, 'H3 loop count=' + returned);
  });

  // H4: shared memory grown from inside the import.
  run('H4', function () {
    let shared = null;
    let grew = 'none';
    const imports = {
      env: {
        grow: function () {
          try { shared.grow(1); grew = 'ok'; } catch (e) { grew = 'threw:' + e.name; }
        }
      }
    };
    try {
      shared = new WebAssembly.Memory({ initial: 1, maximum: 10, shared: true });
    } catch (e) {
      print('OBS-H4 shared memory unavailable: ' + e.name);
      return;
    }
    const inst = new WebAssembly.Instance(new WebAssembly.Module(buildModule()), imports);
    // the module's own memory export is separate; this case only exercises the shared
    // memory object's grow from inside a JS import
    const view = new Uint8Array(shared.buffer);
    Atomics.store(view, 0, 7);
    const ret = inst.exports.run(4);
    print('OBS-H4 shared grow=' + grew + ' byteLength=' + shared.buffer.byteLength +
          ' viewLen=' + view.length + ' atomics=' + Atomics.load(new Uint8Array(shared.buffer), 0) +
          ' run=' + ret);
    expect(Atomics.load(new Uint8Array(shared.buffer), 0) === 7, 'H4 atomics value lost after grow');
  });

  if (problems.length) {
    print(ID + ' ' + problems.join(' | '));
  } else {
    print('85-ok');
  }
})();
