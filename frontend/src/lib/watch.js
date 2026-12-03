/**
 * watch.js — enrich a raw watchlist item into the flat card model the 追蹤
 * (Watch) tab's WatchCard renders (#64).
 *
 * The watchlist (lib/watchlist.js) stores ONLY the tracking intent per sku —
 * `{ sku, name, threshold: { target } }`. To draw a card we need the CURRENT
 * price, the price SERIES (for the sparkline + verdict), the 一年最低, and the
 * 到價 status. All of that lives in the baked costco-history record (history.js's
 * `recordBySku`, fully OFFLINE). This module is the single place that bridges the
 * two: a PURE, null-safe enrichment, so the card template binds a flat object
 * and never computes a number or reaches into a record.
 *
 * Everything is PURE + null-safe (gate 19): a sku with no history record, or a
 * null figure, degrades to "N/A" / an empty sparkline / a 0 progress bar — NEVER
 * a crash and NEVER an em-dash. A missing target reads "未設目標" (honest), not a
 * faked number.
 */
import { priceVerdict, sparkPath } from './monitor.js'
// TWD grouping lives in ONE place (format.js, issue #25).
import { formatTWD } from './format.js'

/**
 * The 到價 progress (0..100) for the card's bar. It reads "how far the current
 * price has dropped from the history high toward the target": at/below target →
 * 100 (the bar is full + green, the 划算 state); far above the target → a small
 * bar. Pure + null-safe: no target, no current, or no usable range → 0 (an empty
 * bar), never NaN.
 * @param {number|null} current
 * @param {number|null} target
 * @param {number|null} low
 * @param {number|null} high
 * @returns {number} 0..100
 */
export function hitProgress(current, target, low, high) {
  if (target == null || !Number.isFinite(target)) return 0
  if (current == null || !Number.isFinite(current)) return 0
  if (current <= target) return 100 // 到價: full bar
  const top = high != null && Number.isFinite(high) ? high : current
  const bottom = low != null && Number.isFinite(low) ? low : current
  const range = top - bottom
  if (range <= 0) return 0 // flat range, no progress to show
  const pct = ((top - current) / (top - target)) * 100
  return Math.max(0, Math.min(100, Math.round(pct)))
}

// Whether the current price has met (or beaten) the target. Null-safe.
export function isHit(current, target) {
  return target != null && current != null && Number.isFinite(current) && current <= target
}

// The card's 3 colour tiers (WatchCard.vue's verdictColor): 划算/回落 → good,
// 接近高點 → warn, 平穩/無歷史 → muted (the warm tertiary). priceVerdict returns a
// richer verdict code; this collapses it onto the card's tiers (one mapping, so
// the template never branches on a verdict string).
function verdictLevel(code) {
  if (code === 'all_time_low' || code === 'good_deal') return 'good'
  if (code === 'near_high') return 'warn'
  return 'muted' // 'stable' + 'unknown' (no history) → the neutral tier
}

/**
 * The card's verdict `{ text, level }` from a sku's raw costco-history record.
 * watch.js is the ONE place that bridges the record to monitor.js's `priceVerdict`
 * (the verdict SSOT — never re-derived here): it feeds `priceVerdict` the metrics
 * it wants (points / atAllTimeLow / dropPctFromHigh, read from the record's
 * snake_case fields) and maps its `{ verdict, label }` onto the card's
 * `{ text, level }` shape. Null-safe (gate 19): a null record degrades to the
 * honest "無歷史資料" + the muted tier — never a crash or an em-dash.
 * @param {object|null} record a recordBySku record, or null
 * @returns {{ text: string, level: 'good'|'warn'|'muted' }}
 */
export function verdictFor(record) {
  if (!record || typeof record !== 'object') return { text: '無歷史資料', level: 'muted' }
  const points =
    record.points != null
      ? record.points
      : Array.isArray(record.series)
        ? record.series.length
        : 0
  const atAllTimeLow =
    record.at_all_time_low != null ? record.at_all_time_low : record.atAllTimeLow ?? false
  const dropPctFromHigh =
    record.drop_pct_from_high != null
      ? record.drop_pct_from_high
      : record.dropPctFromHigh ?? 0
  const v = priceVerdict({ points, atAllTimeLow, dropPctFromHigh })
  return { text: v.label, level: verdictLevel(v.verdict) }
}

/**
 * The 目標 text for the price line. A real target → "目標 $X" (grouping via
 * formatTWD, the TWD SSOT); no target → the honest "未設目標" (gate 19, never
 * "—").
 * @param {number|null} target
 * @returns {string}
 */
export function targetText(target) {
  return target == null ? '未設目標' : `目標 $${formatTWD(target)}`
}

/**
 * Enrich ONE raw watchlist item into the flat card model WatchCard binds.
 *
 * @param {object} raw       the raw watchlist item `{ sku, name, threshold:{target}, category? }`
 * @param {object|null} record the sku's costco-history record (recordBySku), or null
 * @param {object|null} catalog the sku's catalog item (for the 查看 detail + a
 *                             current-price fallback), or null
 * @returns {object} the enriched card model:
 *   { sku, name, cat, current, target, targetText, hit, progress,
 *     verdict: { text, level }, series, spark, low, high, points }
 */
export function enrichWatchItem(raw, record, catalog) {
  raw = raw && typeof raw === 'object' ? raw : {}
  const sku = raw.sku ?? null
  const name = raw.name || (record && record.name) || 'N/A'
  const cat = raw.category || raw.cat || null

  const series =
    record && Array.isArray(record.series) ? record.series : []
  // Current price: prefer the history record (its `current`), fall back to the
  // catalog item's price, else null (→ "N/A", never a fake).
  const current =
    (record && record.current != null ? record.current : null) ??
    (catalog && catalog.price != null ? catalog.price : null)
  const target = raw.threshold && raw.threshold.target != null ? raw.threshold.target : null
  const low = record && record.low != null ? record.low : null
  const high =
    (record && record.high != null ? record.high : null) ??
    (series.length
      ? Math.max(...series.map((p) => (p && p.price != null ? p.price : Number.NaN)))
      : null)

  const hit = isHit(current, target)
  const progress = hitProgress(current, target, low, high)

  return {
    sku,
    name,
    cat,
    current: current == null ? null : current,
    target,
    targetText: targetText(target),
    hit,
    progress,
    verdict: verdictFor(record),
    series,
    spark: sparkPath(series, 100, 28, 2),
    low,
    high: Number.isFinite(high) ? high : null,
    points: series.length,
  }
}

/**
 * Enrich a whole raw watchlist into card models.
 * @param {Array<object>} rawList raw watchlist items
 * @param {(sku)=>object|null} recordFor sku → history record (recordBySku)
 * @param {(sku)=>object|null} catalogFor sku → catalog item (catalog lookup)
 * @returns {Array<object>} the enriched card models (junk rows drop to null-safe)
 */
export function enrichWatchList(rawList, recordFor, catalogFor) {
  const list = Array.isArray(rawList) ? rawList : []
  return list.map((raw) =>
    enrichWatchItem(
      raw,
      recordFor ? recordFor(raw && raw.sku) : null,
      catalogFor ? catalogFor(raw && raw.sku) : null,
    ),
  )
}
