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
//
// Hardening pass (follow-up to #76 review) closes four detection gaps the first
// cut had:
//   M1  the old matcher grabbed only the FIRST `.cls { ... }`, so a SECOND rule
//       block for the same root (an override added later) was invisible.
//   M2  the declaration regex missed `margin` outright and the logical
//       `padding-block` / `padding-inline` (+ -start/-end) shorthands.
//   M3  the `^`-anchored top-level match could not see rules nested inside an
//       `@media` (or other at-rule) block.
//   N1  unanchored `padding` could false-positive on `spacer:` / `scroll-*`;
//       N2 case (`PADDING:`) slipped through; N3 a comment could smuggle a
//       declaration past a naive scan. All three are addressed below.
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

/** Strip CSS comments so they can neither smuggle nor mask a declaration. */
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** Escape a literal string for safe interpolation into a RegExp. */
const escapeRe = (s) => s.replace(/[/\\^$*+?.()|[\]{}]/g, '\\$&')

/**
 * Collect EVERY rule block whose selector targets `.cls` as a whole class —
 * top-level AND nested inside `@media`/at-rules — as `{ sel, body }` pairs.
 *
 * Unlike the first cut (single `^`-anchored match), this walks all `{ ... }`
 * blocks, so it sees M1 (multiple `.cls {}` rules) and M3 (rules inside an
 * at-rule). The `(?![\w-])` lookahead keeps `.cls` from matching a sibling
 * like `.na-period` when the target class is `na`.
 */
function ruleBlocks(src, cls) {
  const clean = stripComments(src)
  const blocks = []
  const blockRe = /([^{}]*)\{([^{}]*)\}/g
  const clsRe = new RegExp('\\.' + escapeRe(cls) + '(?![\\w-])')
  let m
  while ((m = blockRe.exec(clean)) !== null) {
    if (clsRe.test(m[1])) blocks.push({ sel: m[1].trim(), body: m[2] })
  }
  return blocks
}

// padding / margin in every form that affects box bounds: shorthand, longhand
// (-top/-right/-bottom/-left) and logical (-block/-inline/-block-start/...).
// Anchored on start / whitespace / `;` so `spacer:` and `scroll-padding:` can't
// false-positive (N1); the `i` flag so `PADDING:` can't slip past (N2).
const PADDING_OR_MARGIN = /(^|[\s;])\s*(?:padding|margin)(?:-[a-z]+)*\s*:/i

describe('mobile page-bounds CSS source guard (#76)', () => {
  it('shell .m-content declares the padding (bounds SSOT exists)', () => {
    const shell = read('MobileApp.vue')
    const blocks = ruleBlocks(shell, 'm-content')
    expect(blocks.length, '.m-content rule block not found in MobileApp.vue').toBeGreaterThan(0)
    const body = blocks.map((b) => b.body).join('\n')
    expect(body).toMatch(/padding:\s*var\(--sp-3\)/)
    // N4: the bottom room for the fixed bottom bar is part of the same contract.
    expect(body).toMatch(/padding-bottom:\s*var\(--sp-8\)/)
  })

  it.each(TABS)('%s root .%s does not stack its own padding', (file, cls) => {
    const blocks = ruleBlocks(read(file), cls)
    // Sanity: the root class must still exist — a rename would otherwise make
    // the "no padding" assertion pass vacuously.
    expect(blocks.length, `.${cls} rule block not found in ${file}`).toBeGreaterThan(0)
    for (const b of blocks) {
      expect(
        PADDING_OR_MARGIN.test(b.body),
        `${file} .${cls} (${b.sel}) stacks padding/margin — bounds belong to .m-content`
      ).toBe(false)
    }
  })
})