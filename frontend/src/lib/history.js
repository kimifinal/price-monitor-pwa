/**
 * history.js — turn a /api/costco/history payload into the card
 * objects the 歷史價格比價 UI renders, with a FULLY-OFFLINE loader.
 *
 * Issue #6: the app must render its price-movement cards with no network. The
 * offline path is: try the live API (the service worker in src/sw.js serves the
 * cache, or the baked-in snapshot on a miss); if the live fetch fails outright,
 * read the committed snapshot JSON directly (it ships in the install bundle, so
 * it is available even on a never-online first load).
 *
 * The mapper `cardsFromHistory` is pure and is the single place that bridges the
 * backend's snake_case metrics to the camelCase `metrics` the card renderer
 * (PriceHistory.vue / monitor.js) consumes — so a Costco item and any other
 * tracked source render identically (the multi-source SSOT).
 */
import { SNAPSHOT_DIR, joinBase } from './offline-cache.js'
// #55 特價紀錄: the 賣場 row renders the sku's REAL costco-history series offline.
// Build-time import of the baked snapshot (the SAME pattern as catalog.js / mvm.js),
// so the detail view needs zero network — `recordBySku` (below) is its bySku lookup.
import costcoHistoryData from '../data/costco-history.json'
// #135: live-first — master 最新 snapshot（live-data bootstrap 填入的 slot）
// 優先；bundled import 降為離線 fallback。slot 無值時行為與純 bundled 相同。
import { resolveHistorySource } from './live-data.js'

/** Committed baked-in snapshot, resolved relative to the app base. */
export const SNAPSHOT_PATHS = {
  costco: { live: 'api/costco/history', snapshot: joinBase(SNAPSHOT_DIR, 'costco-history.json') },
}

/**
 * Map one backend item (snake_case metrics + verdict + optional `series`) to a
 * card the renderer can draw. Accepts both the list-item form (no `series`) and
 * the per-sku/coin form (carries `series` for the sparkline). Returns null for
 * junk so a bad item can't poison the list.
 */
export function mapItem(item, source) {
  if (!item || typeof item !== 'object') return null
  const series = (Array.isArray(item.series) ? item.series : [])
    .map((p) => (typeof p === 'number' ? p : p && typeof p.price === 'number' ? p.price : Number.NaN))
    .filter((v) => Number.isFinite(v))
  const dropPct =
    item.drop_pct_from_high != null
      ? item.drop_pct_from_high
      : item.dropPctFromHigh != null
        ? item.dropPctFromHigh
        : (item.verdict && item.verdict.dropPct) != null
          ? item.verdict.dropPct
          : 0
  const metrics = {
    points: item.points != null ? item.points : series.length,
    atAllTimeLow: item.at_all_time_low != null ? item.at_all_time_low : item.atAllTimeLow ?? false,
    dropPctFromHigh: dropPct,
  }
  const card = {
    name: item.name || item.sku || `#${item.sku}`,
    current: item.current,
    metrics,
    url: item.url,
    source: source || item.source || item.tag || 'costco',
    currency: item.currency || '',
    tag: item.tag,
  }
  if (series.length) card.series = series
  return card
}

/**
 * Map a payload — `/api/*` ({count, items: []}) or a bare item array — into
 * renderable cards. Source threads through so a card keeps its source label.
 * @returns {Array<object>} possibly empty
 */
export function cardsFromHistory(payload, source) {
  if (!payload || typeof payload !== 'object') return []
  const items = Array.isArray(payload) ? payload : payload.items
  if (!Array.isArray(items)) return []
  return items.map((it) => mapItem(it, source)).filter(Boolean)
}

function joinUrl(base, rel) {
  // Collapse a trailing slash in the base: './' + 'api/x' must yield './api/x'.
  // The old `${base}/` produced './/api/x', which the URL parser resolves to a
  // '//api/x' path that the service worker's API matcher no longer recognises,
  // breaking the offline snapshot fallback.
  const b = base ? `${base.replace(/\/+$/, '')}/` : ''
  return b + rel
}

/**
 * Load live history for the movement cards, degrading gracefully all the way to
 * the committed snapshot. NEVER throws — a total failure yields [] so the UI can
 * still render its hard-coded fallback samples. Each endpoint falls back to its
 * own baked snapshot so even a never-online load shows the last known series.
 *
 * @param {string} baseURL e.g. import.meta.env.BASE_URL
 * @param {object} [opts] { fetch?: typeof fetch }
 * @returns {Promise<Array<object>>}
 */
export async function loadLiveHistory(baseURL = '', opts = {}) {
  const fetch = opts.fetch || globalThis.fetch
  if (typeof fetch !== 'function') return []
  // An injected fetch is the test seam — always exercise the live probe there.
  // In the browser, only probe when something can answer /api (the SW or a dev
  // proxy); see #106 in tryEndpoint.
  const mayProbeLive = Boolean(opts.fetch) || liveProbePossible()
  const costco = await tryEndpoint(
    SNAPSHOT_PATHS.costco,
    baseURL,
    'costco',
    fetch,
    mayProbeLive,
  )
  return costco
}

function liveProbePossible() {
  try {
    if (import.meta.env?.DEV) return true
    return Boolean(navigator.serviceWorker?.controller)
  } catch {
    return true
  }
}

async function tryEndpoint({ live, snapshot }, baseURL, source, fetch, mayProbeLive) {
  // 1) live API (served by the SW: fresh cache when online, snapshot when offline)
  // #106: only probe when something can actually answer. On static hosting
  // (GitHub Pages) a first visit has no SW controller yet, so /api 404s — and
  // the browser logs that 404 to the console no matter how the catch swallows
  // it. Once the SW controls the page it answers /api from its cache, so the
  // probe is skipped exactly when it would be pure console noise; the baked
  // snapshot below renders the same cards either way (offline behaviour kept).
  if (mayProbeLive) {
    try {
      const res = await fetch(joinUrl(baseURL, live), { cache: 'no-store' })
      if (res && res.ok) {
        const cards = cardsFromHistory(await res.json(), source)
        if (cards.length) return cards
      }
    } catch {
      /* offline / 404 — fall through to the baked snapshot */
    }
  }
  // 2) baked-in snapshot (committed, always in the install bundle → offline-safe)
  try {
    const res = await fetch(joinUrl(baseURL, snapshot), { cache: 'no-store' })
    if (res && res.ok) return cardsFromHistory(await res.json(), source)
  } catch {
    /* nothing reachable — caller renders its hard-coded fallback samples */
  }
  return []
}

/**
 * #55 特價紀錄: the sku's costco-history record for the 賣場 row — a REAL price
 * series (so ProductDetail can draw a sparkline + verdict + 特價幾次 / 一年最低 /
 * 現價 / 省 / 檔期). Built ONCE from the baked snapshot (build-time import, like
 * catalog.js / mvm.js), keyed by sku, so it is fully OFFLINE with zero network.
 * Pure + null-safe (gate 19): a null / non-sku key, or a sku with no history row,
 * returns null — the 賣場 row then reads "尚無歷史" (never a crash / undefined).
 * @param {string|number} [sku]
 * @returns {object|null} the raw record (series / current / low / points /
 *   drop_pct_from_high / at_all_time_low), or null
 */
let _historyBySku = null
// #135: memo 失效鍵 — source identity 變了（bootstrap 換來源）就重建。
let _historySrc = null
function historyBySku() {
  const src = resolveHistorySource(costcoHistoryData)
  if (_historyBySku && _historySrc === src) return _historyBySku
  const bySku = new Map()
  const items = Array.isArray(src?.items) ? src.items : []
  for (const it of items) {
    if (it && it.sku != null) bySku.set(String(it.sku), it)
  }
  _historyBySku = bySku
  _historySrc = src
  return bySku
}

export function recordBySku(sku) {
  if (sku == null) return null
  return historyBySku().get(String(sku)) ?? null
}

/**
 * #56 線上歷史序列: the sku's online price series for the 特價紀錄 線上 row.
 * 合併自兩份 baked snapshot——每日目錄價觀測（costco-history，與 recordBySku
 * 同一份）＋MVM 檔期目錄——build-time import（like catalog.js / mvm.js），keyed
 * by sku，so the online curve is fully OFFLINE with zero network. 兩個來源皆無
 * （無每日觀測也無檔期點）的 sku returns null → the 線上 row keeps its honest
 * "待補" placeholder (never a faked curve). Re-exported from mvm.js (the
 * MVM SSOT) so the detail view imports both history maps from one place.
 * @param {string|number} [sku]
 * @returns {object|null} an online record (series / current / low / high /
 *   drop_pct_from_high / at_all_time_low / points / hasSeries), or null
 */
export { onlineRecordBySku } from './mvm.js'
