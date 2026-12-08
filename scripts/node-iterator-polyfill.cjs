// Preloaded via NODE_OPTIONS in the `test` script (applies to every vitest
// worker process, which `setupFiles` does not — jsdom loads during worker
// startup, before setup files run).
//
// jsdom >= 26 subclasses the ES2025 `Iterator` global
// (lib/jsdom/living/helpers/dom-tree.js), which only exists natively in
// Node >= 22. The prow presubmit image runs Node 20, so without this
// polyfill every jsdom-environment worker crashes at startup with
// "ReferenceError: Iterator is not defined" (74 unhandled errors) even
// though all tests pass. See kubestellar/docs issue 7354.
//
// core-js installs a constructible `Iterator` with the iterator-helpers
// prototype methods; on Node >= 22 the native implementation is kept.
if (typeof globalThis.Iterator === 'undefined') {
  require('core-js/actual/iterator')

  // jsdom >= 30 also reads every JS global out of the fresh vm context it
  // creates per window (lib/jsdom/browser/Window.js: vm.runInContext(name,
  // window) for each host global it found, which now includes our polyfilled
  // `Iterator`). A fresh context on Node 20 has no native Iterator, so window
  // creation throws "ReferenceError: Iterator is not defined" from inside
  // runInContext. Mirror the polyfilled Iterator into every new context.
  const vm = require('vm')
  const originalCreateContext = vm.createContext
  vm.createContext = function (...args) {
    const context = originalCreateContext.apply(this, args)
    // createContext returns the contextified object (or the context's global
    // object with DONT_CONTEXTIFY); property sets on it reflect as globals
    // inside the context.
    const globalObject =
      context !== null && typeof context === 'object' ? context : args[0]
    try {
      if (
        globalObject &&
        vm.runInContext('typeof Iterator', globalObject) === 'undefined'
      ) {
        globalObject.Iterator = globalThis.Iterator
      }
    } catch {
      // Non-contextified or frozen targets: leave untouched.
    }
    return context
  }
}

// jsdom >= 30 also calls the ES2024 `Promise.withResolvers` (added in
// Node 22) from lib/jsdom/living/nodes/Document-impl.js close(), so on the
// Node 20 prow image every jsdom window teardown crashes with
// "TypeError: Promise.withResolvers is not a function" — same 74
// unhandled-errors-exit-1 pattern as the Iterator gap, which masked this one
// until it was fixed. Polyfill it on the host realm and mirror it into every
// vm context (jsdom windows get the context realm's `Promise`).
function withResolversPolyfill () {
  let resolve, reject
  // eslint-disable-next-line promise/param-names
  const promise = new this((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

if (typeof Promise.withResolvers !== 'function') {
  Object.defineProperty(Promise, 'withResolvers', {
    value: withResolversPolyfill,
    writable: true,
    configurable: true
  })

  const vm = require('vm')
  const originalCreateContext = vm.createContext
  vm.createContext = function (...args) {
    const context = originalCreateContext.apply(this, args)
    const globalObject =
      context !== null && typeof context === 'object' ? context : args[0]
    try {
      if (
        globalObject &&
        vm.runInContext('typeof Promise.withResolvers', globalObject) ===
          'undefined'
      ) {
        const contextPromise = vm.runInContext('Promise', globalObject)
        Object.defineProperty(contextPromise, 'withResolvers', {
          value: withResolversPolyfill,
          writable: true,
          configurable: true
        })
      }
    } catch {
      // Non-contextified or frozen targets: leave untouched.
    }
    return context
  }
}

// vitest's DefaultReporter calls the ES2024 `Map.groupBy` (added in Node 21)
// when it formats failed attempts (dist/chunks/cli-api.*.js,
// formatErrorAttempts). On the Node 20 prow image that runs AFTER a failing
// test has been detected, so the run dies with
// "TypeError: Map.groupBy is not a function or its return value is not
// iterable" while printing the summary — the failure count is reported but
// the failing test's name and assertion message are lost, exactly when they
// are needed. That is why several presubmits showed a bare "Failed Tests 1"
// (kubestellar/docs#7836; the image pin itself is tracked in #7838).
//
// The reporter runs in the main vitest process, which `npm test` starts under
// this same NODE_OPTIONS preload, so the host realm is enough — no vm-context
// mirroring is needed for the reporter path. Grouping is SameValueZero, which
// Map.get already gives us (including -0 -> +0 normalization).
function groupByPolyfill (items, callback, thisArg) {
  const groups = new Map()
  for (const item of items) {
    const key = callback.call(thisArg, item)
    const group = groups.get(key)
    if (group === undefined) groups.set(key, [item])
    else group.push(item)
  }
  return groups
}

if (typeof Map.groupBy !== 'function') {
  Object.defineProperty(Map, 'groupBy', {
    value: groupByPolyfill,
    writable: true,
    configurable: true
  })
}

// The `test` script preloads this file with a cwd-relative path
// (`--require ./scripts/node-iterator-polyfill.cjs`). Node resolves that
// against the cwd of EACH process, so a child `node` process a test spawns
// with a tmpdir cwd dies at startup with MODULE_NOT_FOUND before running
// anything. Rewrite NODE_OPTIONS to this file's absolute path so inherited
// environments keep working from any cwd.
const RELATIVE_SPEC = './scripts/node-iterator-polyfill.cjs'
if (
  process.env.NODE_OPTIONS &&
  process.env.NODE_OPTIONS.includes(RELATIVE_SPEC) &&
  !__filename.includes(' ')
) {
  process.env.NODE_OPTIONS = process.env.NODE_OPTIONS
    .split(RELATIVE_SPEC)
    .join(__filename)
}
