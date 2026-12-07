import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

// #76 — mobile page-bounds CSS-source guard.
//
// Page bounds (the horizontal/vertical insets every tab's content column gets)
// belong to the MobileApp shell: `.m-content` is the SINGLE SOURCE OF TRUTH and
// hands every tab the same `padding: var(--sp-3)` (+ bottom room). Tab roots
// (.mvm-m / .na / .w-list / .cat-m / .me-list) must NOT stack their own padding
// on top — #76 was exactly that: `.na` carried a leftover
// `padding: var(--sp-3) var(--sp-4) calc(...)` layer from #48, making the New
// Arrivals tab's margins wider than every other tab (28px vs 12px per side).
//
// Like the #22 a11y and #29 touch-action guards, this asserts on the SOURCE that
// feeds the build (deterministic, offline-safe, no build step): Vite's minifier
// only strips whitespace/comments, so a declaration added to a tab root survives
// into dist and would show up here first.
//
// Resolution: resolve component sources relative to THIS test file via
// import.meta.url (frontend/tests/unit -> frontend/src), independent of cwd.
const here = dirname(fileURLToPath(import.meta.url))
const mobileDir = join(here, '..', '..', 'src', 'components', 'mobile')
const read = (name) => readFileSync(join(mobileDir, name), 'utf8')

// (file, root CSS class of the tab)
const TABS = [
  ['MvmMobileCatalog.vue', 'mvm-m'],
  ['NewArrivalsMobile.vue', 'na'],
  ['WatchMobile.vue', 'w-list'],
  ['CatalogMobile.vue', 'cat-m'],
  ['MeMobile.vue', 'me-list'],
]

/** Extract the top-level rule block for `.cls { ... }` (no nesting support needed). */
function ruleBlock(src, cls) {
  const m = src.match(new RegExp('^\\.' + cls + '\\s*{([^}]*)}', 'm'))
  if (!m) throw new Error(`rule .${cls} not found`)
  return m[1]
}

describe('mobile page-bounds CSS source guard (#76)', () => {
  it('shell .m-content declares the padding (bounds SSOT exists)', () => {
    const shell = read('MobileApp.vue')
    expect(ruleBlock(shell, 'm-content')).toMatch(/padding:\s*var\(--sp-3\)/)
  })

  it.each(TABS)('%s root .%s does not stack its own padding', (file, cls) => {
    const block = ruleBlock(read(file), cls)
    expect(block).not.toMatch(/(^|\s)padding(-top|-right|-bottom|-left)?\s*:/)
  })
})