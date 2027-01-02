# v8probes

Probes for the V8 d8 line. Each file runs in its own d8 process against a pinned
build, and the workflow records one RESULTS line per file:

    <file>  exit=<code>  verdict=<pass|asan|mismatch|no-crash-nonzero>  flags=<flags>

`verdict=mismatch` comes from a marker line at the start of a line:
`CANARY-`, `NATURAL-MISCOMPILE-` or `CANDIDATE-`. Silence means the probe agreed
with its reference. A non-zero exit with no marker is reported as
`no-crash-nonzero` so it cannot be mistaken for a pass.

Pins: primary `ac27cdef9f6b34eb0df0842974001cc4fcca4dbc` (V8 15.9.128.73, Chrome
Stable 159.0.8154.112, pinned 2026-12-17) and secondary
`a4ab7dacbf09da8149be0120f757071c0684c9c6` (V8 16.1.169.5, branch-heads/16.1,
pinned 2026-12-23). The secondary pin tracks branch-heads/16.1 on a weekly
cadence, or sooner when a candidate needs re-testing against newer code: that
branch takes a patch release every day or two and rebuilding both legs for
each one costs 75 minutes to learn nothing. The pin dates are recorded in the
workflow env and echoed into every published meta.txt, so a verdict names the
pair it covered and when each pin was taken. Every binary prints its own provenance line
(`[pin] provenance: rev=...;args=...;san=asan;v8=...`) and the probe-only workflow
refuses to run if the revision does not match what the dispatch expected.

## Controls

- `00-smoke.js` - the binary runs and prints the provenance line.
- `10-canary-592586831.js` - positive control: V8 bug 592586831 (JSToObject
  TypeGuard), fixed upstream on main and cherry-picked to M160. Crashes the
  primary pin (exit 139) and passes on the secondary. Needs
  `--allow-natives-syntax` for forced optimization, so it validates the harness
  and the two-revision differential, not reachability.
- `11-canary-592586831-natural.js` - the same shape driven only by ordinary
  warmup, no flags. Clean on both pins: a canary is not a reachability proof.
- `20-canary-595127904.js`, `21-canary-595127904-maglev.js` - a second upstream
  fix whose absence at the pin does not reproduce: a fix merged to 16.x can
  address a bug introduced after the 15.9 branch point.

## Self-checking candidates

Each compares an optimized path against a reference computed a different way and
prints `CANDIDATE-<id>` only on disagreement. All of these are clean on both pins.

- `50-cand-batch1.js` - imul/bitwise vs BigInt, float index arithmetic vs a BigInt
  bounds check, string charCodeAt/codePointAt/slice vs a code-unit array,
  typed-array vs DataView on the same buffer, Map/Set SameValueZero vs a list
  model, sort multiset and order via exact bit-pattern fingerprints.
- `51-cand-batch2.js` - forEach/map/filter whose callback grows the receiver,
  join with a mutating toString, regexp execAll/replace/sticky, for-in while the
  object is mutated (including dictionary mode), index normalization at 2^31 and
  2^32-1.
- `53-cand-mutation-attack.js` - crash checks: sort comparator that empties,
  grows, dictionary-modes, kind-flips or holes the array; forEach/map/join that
  truncate; splice/concat/slice whose valueOf or getter mutates the receiver.
- `54-cand-dataview-rab.js` - DataView byteLength and data pointer across a
  resize of a resizable ArrayBuffer (Maglev records both as constant known
  properties when --track-array-buffer-views is off).
- `55-cand-detach-midbuiltin.js` - detaching or resizing a buffer from a valueOf
  that runs in the middle of a builtin (typed array set/fill/subarray, DataView
  accessor, ArrayBuffer slice, copyWithin, indexOf/lastIndexOf, padStart).
- `56`, `57`, `58` - a holey element load and `in` after an index appears on
  Array.prototype by assignment, by defineProperty, and by setPrototypeOf.
- `59-cand-array-species.js` - slice/concat after Array.prototype.constructor is
  replaced.
- `60-cand-array-iterator.js` - spread and for-of after
  Array.prototype[Symbol.iterator] is replaced.
- `62`, `63`, `64` - charCodeAt, substring and indexOf after the method itself is
  replaced on String.prototype.
- `65`, `66` - includes/indexOf/lastIndexOf after an index appears on
  Array.prototype by assignment and by defineProperty.
- `69-cand-map-species-ctor.js` - map/filter after `Array[Symbol.species]` is
  replaced. The reduced map builds its result from the native context's Array
  constructor under a dependency on the ArraySpeciesProtector, so the replacement
  must deoptimize it. (Probe 59 covers the other lookup, `Array.prototype.constructor`.)
- `70-cand-proxy-keys-refresh.js` - Object.keys/values/entries and for-in over a
  Proxy whose `ownKeys` trap returns a different key set on each call: every call
  must reflect the trap, never a snapshot cached during warmup.
- `71-cand-typedarray-length-mutation.js` - typed-array builtins whose index or
  offset argument resizes the buffer under the view (set/fill/copyWithin/subarray
  plus the reducers). A typed array's length can change mid-call in a way a
  JSArray's cannot, so this checks reads and writes against the current backing
  store.
- `67-cand-iteration-mutation.js` - the iteration reducers (forEach, reduce,
  some, every, find, findLast, map, filter) with a callback that truncates,
  grows, kind-flips or dictionary-modes the receiver mid-loop; asserts the
  captured-length behaviour, callback counts, map's result length and a crash
  check. Reading the reducer first explains why this holds: SafeLoadElement
  re-loads the length and bounds-checks each index after the callback.

- `74-cand-typedarray-transfer-reducers.js` - detaching the backing store from
  inside a typed-array builtin with `ArrayBuffer.prototype.transfer` /
  `transferToFixedLength`, rather than resizing it. Covers every reducer with a
  detaching callback, sort with a detaching comparator, `set` with a source-length
  getter that transfers the target's buffer, and a DataView on a transferred-away
  buffer. The reducers keep honouring the length they captured, read `undefined`
  after the detach and write into a result of the captured length; the transferred
  store is never written through the detached view. Clean on the primary pin
  (run 51925526925), ASAN clean, identical to Node 22. One observation recorded
  there: `set` on a target that is detached by the source-length getter returns
  without the RangeError the spec requires (it writes nothing), which is the same
  class as probe 72 - a correctness deviation, not memory safety.

- `75-cand-typedarray-change-by-copy.js` - `with`, `toSorted`, `toReversed` on a
  typed array, and `with`/`toSorted`/`toSpliced` on an ordinary array, where the
  index/start conversion, the value conversion or the sort comparator detaches or
  shrinks the buffer mid-call. Typed arrays have no `toSpliced`, so the splice-shaped
  case belongs to `Array.prototype`. Clean on the primary pin (run 51926021985),
  ASAN clean. The receiver's captured length is honoured, out-of-range reads come
  back as 0, and `with` throws the RangeError the spec requires once the buffer is
  detached. One benign differential recorded: the pin's sort calls the comparator
  8 times where Node 22 calls it 4, with the same result - an implementation change
  in sort, not a memory-safety difference.

- `76-cand-groupby-mutation.js` - Object.groupBy, Map.groupBy and Array.from with a
  callback that truncates, grows or dictionary-modes the source. Clean on the primary
  pin (run 51942754810), ASAN clean, every observed line identical to Node 22. Two
  behaviours recorded, both correctness only: groupBy stops early when the source is
  truncated mid-iteration instead of honouring the length it captured, and it chases
  a source the callback grows (104 calls on a 4-element array) instead of stopping at
  the captured length. In-bounds throughout.
- `77-cand-iterator-helper-mutation.js` - Iterator.prototype map/filter/take/drop/
  flatMap over an array or typed-array iterator whose source is truncated, grown,
  dictionary-moded, detached or resized between next() calls. Clean on the primary
  pin (run 51942754810), ASAN clean, identical to Node. The array iterator re-checks
  the current length on every next(), a detached buffer makes next() throw TypeError
  rather than read freed memory, and a shrunk resizable buffer ends iteration at the
  new length.
- `78-cand-at-flat-findlast-mutation.js` - findLast/findLastIndex walking backwards
  while the callback truncates or dictionary-modes the receiver, `at` with an index
  conversion that shrinks or detaches the receiver (array and typed array), flat and
  flatMap with a mutating callback or a deleting getter, and replaceAll driven through
  a @@replace getter on the pattern (including one that throws).

- `79-cand-grow-realloc-midbuiltin.js` - the grow direction, which is the one that
  forces the backing store to be reallocated, so a pointer or length captured before
  the user code points into freed memory rather than merely past a shorter end.
  Covers typed-array set/copyWithin/fill with a getter or value conversion that
  resizes a resizable buffer upward, sort with a comparator that does the same, a
  length-tracking subarray view created before the grow, ArrayBuffer.prototype.slice
  across a grow between its two conversions, and Array.prototype.sort whose comparator
  pushes the array into new capacity.

- `80-cand-jit-grow-realloc.js` - the grow direction through optimized code rather
  than a builtin: a store whose value expression grows the buffer, a loop bounded by
  `ta.length` whose body calls back into code that grows it, the same for a plain
  JSArray grown into new capacity, a DataView store whose offset conversion grows the
  buffer, a load after a grow in the same optimized function, and the loop shape where
  the grow happens inside a helper the engine may have inlined during warmup.
- `81-cand-jit-stale-view.js` - an optimized function that keeps a typed-array element
  access across a change to its backing store made in another frame: a grow, a detach,
  or a second view on the reallocated store. This is the use-after-free shape - a
  read of freed memory, or a write into a store that now belongs to another buffer.

- `82-cand-regexp-flags-mutation.js` - first probe on the RegExp / string-builtin
  surface, opened after the typed-array thread was closed as negative. Covers own
  `global`/`sticky`/`unicode` accessors on a RegExp instance that flip on every read,
  `exec` returning an array-like whose getters mutate `lastIndex`, a 20000-deep cons
  string sliced and then matched, `split`'s limit conversion mutating the regexp, and
  `Symbol.species` on a RegExp subclass driven through `split`.

- `83-cand-regexp-reentrancy.js` - second RegExp probe: `matchAll` driven by an
  `exec` installed on the species-constructed clone that advances `lastIndex` by two,
  by zero, and backwards (one exec call per iteration, no run past the subject); a
  replacement function that re-enters `replace` on the same regexp and subject; a
  getter-only `@@replace`/`@@match` read exactly once per operation; case-insensitive
  and unicode matching across a 5000-deep sliced cons string against the flattened
  equivalent; a `split` limit conversion that throws, followed by a working split; and
  a `split` with a limit of 1e9 over 1001 parts. Also records that an own `exec` on the
  original regexp is never consulted by `matchAll`, because the iterator runs on the
  species clone.

- `84-cand-string-length-limits.js` - length arithmetic in the string builtins:
  repeat/padStart/padEnd with counts at 2^31, 2^32 and MAX_SAFE_INTEGER (all must
  throw RangeError before allocating), the same counts arriving from a valueOf, a
  throwing valueOf and a throwing normalize form argument followed by a working
  normalize, localeCompare and normalize reading their argument once, a regexp with
  500 capture groups replaced through a function that mutates the match array, and a
  replacement function returning a 1 MiB string per match.

- `85-cand-wasm-grow-stale-view.js` - first probe on the Wasm-to-JS boundary. The
  module is built by hand in the probe (no toolchain on the runner): one imported
  function, one exported function, one memory with min 1 / max 100 pages. A grow from
  inside the imported JS function replaces the memory buffer, so a Uint8Array and a
  DataView taken before the grow are stale. Checks that the old view is detached
  (length 0, reads undefined, writes inert and absent from the new store), that the
  stale DataView throws TypeError, that Wasm's own stores after the grow land in the
  new buffer at the right offsets, and that a shared memory grown with Atomics keeps
  its value.

- `86-cand-wasm-trap-grow.js` - second Wasm-boundary probe. A module with two imports
  (grow, boom) and two exported functions, built by hand. Checks that an exception
  thrown by an import unwinds through Wasm and leaves Wasm and its memory usable; that
  a grow followed by a throw still takes effect and detaches the old view; that a store
  above the pre-grow 64 KiB boundary in the next call lands in the new buffer; and that
  a view sampled between four successive grows is detached in every era except the
  newest, which holds its own write.

- `87-cand-gc-during-iteration.js` - first probe on the GC / weak-reference surface,
  using the `gc()` the harness exposes. A WeakRef to an element the loop is iterating
  must not read as undefined while the receiver is strongly reachable even when the
  callback collects; a FinalizationRegistry cleanup triggered inside a builtin runs at
  most once per registration; WeakMap entries for objects created in a callback are
  readable while held; deleting from a Map while iterating it with a collection in the
  middle terminates with the right size; and sort with a comparator that allocates and
  collects keeps every element.

- `88-cand-gc-finalizers-generators.js` - second GC probe. FinalizationRegistry held
  values with an unregistered target that must never produce a cleanup, a WeakRef to a
  builtin's receiver while it lives only on the stack, a generator suspended across a
  forced collection that resumes with its yielded object and a 10000-element local
  intact, an async generator collecting between awaits, a WeakRef chain, and a
  typed-array view used as a WeakMap key across the transfer of its buffer. The parts
  V8 leaves to the scheduler (when a finalizer runs, when an unreachable object is
  actually reclaimed) are printed as observations rather than asserted.

- `89-cand-gc-finalizers-microtask.js` - third GC probe, and the attempt to reach the
  finalizer path without natives syntax: registration, unregister and collection all
  happen inside a promise chain so the engine reaches a microtask checkpoint. It records
  how many cleanups arrive by the time the verdict prints, checks that an unregistered
  target never appears and that the count never exceeds the registrations, and covers a
  WeakRef created in a Proxy trap during a builtin, an iterator that allocates and
  collects on every next(), and a WeakRef to a Wasm memory's pre-grow ArrayBuffer (which
  stays alive but detached). A cleanup that throws is deliberately not tested: it
  surfaces as an uncaught exception after the script ends and terminates the process,
  which the harness would record as a crash that is not a V8 bug.

- `90-cand-wasm-table-indirect.js` - third Wasm probe, the indirect call path. A table
  of funcref (min 2, max 10) with an active element segment, and exported run/growTable.
  Checks in-range call_indirect and its memory side effect, an index past the table end
  trapping with RuntimeError, table.grow making null slots that trap when called,
  WebAssembly.Table.set from JS redirecting a later indirect call, and the instance still
  working after a trap. The element segment needs the table's minimum to cover it, which
  is the kind of encoding mistake to expect when building modules by hand.

- `91-cand-gc-proxy-keys.js` - fourth GC probe. A FinalizationRegistry whose held value
  is itself a WeakRef (deref must be safe whether or not the payload survived), a Proxy
  whose ownKeys and get traps allocate and collect during Object.keys, Object.assign,
  JSON.stringify and for-in, a Proxy whose ownKeys returns a different key set on every
  call, and a get trap that deletes keys mid-iteration.

- `92-cand-serialize-mutation.js` - first probe on the serialization surface. The
  serializer walks the graph and runs user code for ordinary objects, so a getter can
  detach, transfer or resize a buffer the same graph holds after its length was recorded.
  Covers a getter that detaches (DataCloneError), one that shrinks a resizable buffer
  (clone is a consistent snapshot of the shrunk buffer), a view over a buffer in the
  transfer list, a cyclic graph with a resizable buffer, a getter that grows the array
  being serialized (clone keeps the length it started with), and a detached buffer alone.
  Uses structuredClone where it exists (Node, browsers) and d8's serialize/deserialize
  otherwise, printing which path it took.

- `93-cand-intl-mutation.js` - first Intl probe, plus a discovery line for the shell.
  Covers an options object whose getters change answer on every read, a value whose
  valueOf mutates the options mid-format, ListFormat over an array a getter grows during
  iteration, Collator on a 2000-deep cons rope against the flattened copy, a valueOf that
  throws inside format followed by a working format, and a locale array mutated during
  construction. Its first line records which serialization globals the shell has: the
  pinned d8 has neither `serialize`/`deserialize` nor `structuredClone`, so probe 92 runs
  as a documented skip there and its hypotheses are only exercised in Node.

- `94-cand-intl-range-segment.js` - second Intl probe: formatRange with a valueOf that
  mutates the formatter's own options (the formatter keeps the settings it was built
  with), PluralRules.select with a throwing valueOf followed by a working call, Segmenter
  over a 500-deep cons rope against the flattened copy (identical 1002 segments),
  RelativeTimeFormat with getters that change answer on every read, supportedValuesOf with
  a toString that mutates a shared array, and a dump of the shell's `d8` object properties
  to see whether the serialization entry point probe 92 needs is there.

- `95-cand-d8-serializer-mutation.js` - the serialization surface again, this time
  reachable on the pins: probe 94's discovery line showed the d8 shell exposes
  `d8.serializer`, so this probe drives `new d8.serializer()` / `writeValue` /
  `releaseBuffer` / `d8.serializer.deserialize` when it is there and falls back to
  `structuredClone` in Node. Same hypotheses as 92 (getter detaches or shrinks a buffer
  mid-serialization, a view over a transferred buffer, a cyclic graph, a getter that grows
  the array, a detached buffer) plus a dump of the serializer's own method names, so an
  API change shows up as an observation rather than as a fake candidate.

- `96-cand-serializer-discovery.js` - discovery plus test for the serialization entry
  point. Probe 95 guarded on `typeof d8.serializer === 'function'` and skipped on the pin,
  so this probe dumps the shape of `d8`, `d8.serializer` and the globals, then tries four
  APIs in order (static serialize/deserialize on the serializer object, a constructor with
  writeValue/releaseBuffer, the global functions, structuredClone) and runs the detach and
  shrink hypotheses with whichever one works. On the pin it reports the real shape, which
  is what the next probe needs.

- `97-cand-serializer-graph.js` - the full serialization hypothesis set through the
  entry point probe 96 found: transfer list support (the shell's serialize accepts one and
  detaches the source), a view over a transferred buffer, a cyclic graph with a resizable
  buffer, a getter that grows the array being serialized (clone keeps the starting length),
  a Proxy (throws), a SharedArrayBuffer (browsers throw, Node shares the memory - either
  is accepted and the clone is checked for consistency), and the same view cloned either
  side of a resize (each clone matches its own call).

One mutation path per file on purpose: protectors are per-isolate, so the first
invalidation would mask every later case in the same process.

## Observations (behaviour that is not a finding)

- `72-obs-copywithin-shrink.js` - `%TypedArray%.prototype.copyWithin` where the
  target argument's `valueOf` shrinks the resizable ArrayBuffer under the view.
  The engine captures `len` before the conversions, then copies from indices that
  are now past the new length and stores the stale in-view bytes instead of the 0
  the spec requires. Reproduces identically in Node 22 and on the primary pin;
  in-bounds, ASAN clean, so a correctness deviation, not memory safety. Written up in the line's
  NOTES.md ("Observation 1").
- `73-obs-rab-grow-zeroing.js` - the follow-up that decides whether the above
  could disclose anything: does growing a resizable ArrayBuffer expose zeroed
  bytes (ES2024 25.1.5.4 requires it)? Covers a fresh grow, grow after
  write/shrink, grow to a different size than before, the copyWithin shape after
  a write/shrink/grow cycle, the DataView path and a view that existed across the
  shrink. All zeroed on the primary pin (run 51924913627) and in Node 22, so the
  stale bytes in probe 72 are in-view bytes, not a readable tail.

## Differential fingerprints

- `52-fp-batch1.js` - prints `FP-<n>=<value>` for 55 behaviors instead of a
  verdict, so the same probe can run on both pins and the two published logs can
  be diffed. Identical on both pins except the provenance header. Note the limit:
  a differential only shows where the newer revision changed behavior, and a
  change that came from a bug fix is a bug upstream already knows about, so this
  classifies hits rather than finding them.

## What has been ruled out at the pin

- The 15.9 pin contains 592586831 (fix absent, reproduces) and not 595127904 as a
  live bug (fix absent, clean) - so "the fix is absent" says nothing on its own.
- Maglev clears known node aspects on any call; the only exempt builtin is
  CloneFastJSArray, which runs no user code. The DataView/RAB precondition gap is
  covered by that invalidation, not by a guard.
- The keyed-property cache is cleared on any tagged element store
  (PreservesTaggedKeyedProperties covers only double-array stores and
  elements-kind transitions).
- NoElements, ArraySpecies, ArrayIterator and the string-method reductions are
  invalidated by every mutation path probed here.
- Known and not chased: patching RegExp.prototype[Symbol.species] does not make
  @@split construct the species splitter. Results stay correct, so it is a
  correctness deviation, not a memory-safety bug.

## Fuzz lane

Four targets, all in plain mutation mode with hand-written seeds: parser, regexp, json,
and (since 2027-01-01) `v8_simple_wasm_compile_fuzzer`, which is built best-effort in a
separate autoninja step so a missing target cannot break the other three. Verification
run 53058018572: 4160 / 4138 / 4126 / 4150 iterations, no crashes.

## Known gaps

- The FinalizationRegistry held-value path is not exercised. Cleanups arrive only after
  the probe's own checkpoint, so probes 88 and 89 can register, unregister and observe
  that no unregistered target ever fires, but not that a held value is delivered. Reaching
  it would need `%PerformMicrotaskCheckpoint`, which no probe here uses.
- A cleanup that throws terminates the process (seen in Node), so it is excluded from the
  probes rather than reported as a crash.

## Rules

- A disagreement is a candidate, not a finding. A candidate is not a finding until
  it reproduces on both pins and is shown reachable without
  `--allow-natives-syntax`.
- Verify every probe in a second V8 first (`global.print=console.log` under node).
  Five of my own probe bugs were caught that way, one of which would have printed
  a false mismatch.
- A behaviour difference is an observation, not a candidate. It becomes a candidate
  only if it can reach memory the program should not see; probe 73 exists to settle
  exactly that for probe 72.
- GitHub runs `run:` steps with `bash -e`: a pipeline whose reader exits early
  needs `|| true`, and a probe loop needs `set +e`.
- The pin lives in two places in `v8-stable-asan.yml`: the `env` block and the
  `strategy.matrix.include` literals, because a matrix value cannot read `env`. They
  must move together; the `Pin consistency gate` step fails the build when they
  disagree, which is what stopped a refresh from publishing a meta.txt naming a
  revision the binary was not built from.
- Never upload a file whose text came out of a web-page reader: it normalizes
  indentation and a workflow YAML stops parsing. Fetch the byte-exact file with
  curl, patch it, assert `yaml.safe_load` parses it, diff to confirm only the
  intended lines changed, upload, then verify the live blob through the GitHub
  contents API - raw.githubusercontent served a stale copy for minutes and nearly
  hid a break.
