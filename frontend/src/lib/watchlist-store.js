/**
 * watchlist-store.js — #82: the ONE reactive watchlist source (SSOT).
 *
 * Before #82 every screen kept its own copy (`loadWatchlist()` per component),
 * so a watch/unwatch on one card never reached the others — the 追蹤 badge and
 * the 我的 count only refreshed on a full reload. This module is the single
 * reactive state source every screen reads and writes, so a mutation on any
 * card updates the 追蹤 tab, the nav badge and the 我的 stats immediately.
 *
 * Persistence stays offline and untouched: every mutation writes through to
 * `saveWatchlist()` (localStorage), and the seed stays `DEFAULT_WATCHLIST` in
 * `watchlist.js`. This module never changes `watchlist.js`'s public API — it
 * only composes on top of it (loadWatchlist / saveWatchlist / cloneWatchlist).
 *
 * Identity is the sku (compared as a string, exactly like `findEntry` in
 * watchlist.js), so '149699' and 149699 are the same watched item.
 */
import { ref, computed } from 'vue'
import { loadWatchlist, saveWatchlist, cloneWatchlist } from './watchlist.js'

// The single reactive source, seeded from localStorage (or the static seed).
const items = ref(loadWatchlist())

// Write path: persist the current list offline (no server round-trip).
function persist() {
  saveWatchlist(items.value)
}

// Is this sku watched? sku compares as a string, like findEntry.
export function isWatched(sku) {
  if (sku == null) return false
  const key = String(sku)
  return items.value.some((e) => e && e.sku != null && String(e.sku) === key)
}

// Reactive watch count — the nav badge and the 我的 stats read this.
export const count = computed(() => items.value.length)

// The full reactive list (read accessor; mutations go through the API below).
export function list() {
  return items.value
}

// Add an entry (watch). No-op when the sku is already watched.
// @returns {boolean} true when the entry was added.
export function addWatch(entry) {
  if (!entry || entry.sku == null || isWatched(entry.sku)) return false
  const clone = cloneWatchlist([entry])[0]
  items.value = [...items.value, clone]
  persist()
  return true
}

// Remove by sku (unwatch).
// @returns {object|null} the removed entry (for 恢復), or null when absent.
export function removeWatch(sku) {
  if (sku == null) return null
  const key = String(sku)
  const idx = items.value.findIndex((e) => e && e.sku != null && String(e.sku) === key)
  if (idx === -1) return null
  const removed = items.value[idx]
  items.value = items.value.filter((_, i) => i !== idx)
  persist()
  return removed
}

// Toggle: watch when absent, unwatch when present.
// @returns {boolean} the new state — true = now watched.
export function toggleWatch(entry) {
  if (isWatched(entry?.sku)) {
    removeWatch(entry.sku)
    return false
  }
  addWatch(entry)
  return true
}

// Restore a previously removed entry (re-watch) — the Snackbar 恢復 action.
export function restoreWatch(entry) {
  return addWatch(entry)
}

// #92: Persist the per-item "notify me" intent (the bell CTA on the detail
// page). Additive field — threshold logic and every other field stay verbatim.
// @returns {boolean} true when the entry existed and was updated.
export function setNotify(sku, on) {
  if (sku == null) return false
  const key = String(sku)
  const idx = items.value.findIndex((e) => e && e.sku != null && String(e.sku) === key)
  if (idx === -1) return false
  items.value = items.value.map((e, i) => (i === idx ? { ...e, notify: !!on } : e))
  persist()
  return true
}

// Update an entry's target price (the 調整目標 bottom sheet). Keeps every other
// field verbatim. @returns {boolean} true when the entry existed and was updated.
export function updateTarget(sku, target) {
  if (sku == null) return false
  const key = String(sku)
  const idx = items.value.findIndex((e) => e && e.sku != null && String(e.sku) === key)
  if (idx === -1) return false
  items.value = items.value.map((e, i) =>
    i === idx ? { ...e, threshold: { ...(e.threshold || {}), target } } : e,
  )
  persist()
  return true
}

// Test seam: overwrite the store from an injected list (e.g. a `list` prop),
// so component tests keep their data-injection contract on top of the store.
export function seed(entries) {
  items.value = cloneWatchlist(entries)
}