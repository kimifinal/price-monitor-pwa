/**
 * notify.js — #94 通知中心 v1: the PURE event derivation + the read-state
 * persistence for the 通知 sheet.
 *
 * 事件推導 (deriveNotifications) is pure + null-safe (gate 19): it reads the
 * watchlist entries (watchlist-store.js) and the sku's baked costco-history
 * record (history.js's recordBySku) and emits ONE event per satisfied rule —
 *
 *   hit  到價/觸及目標 — isHit(current, target)          (watch.js, the SSOT)
 *   drop 顯著降價      — drop_pct_from_high >= 門檻      (default 10%)
 *   low  歷史新低      — at_all_time_low === true
 *
 * HONEST BOUNDARY: a sku with NO history record produces NO events — a
 * notification must be grounded in real price data, never invented. An event
 * id is `${sku}:${type}:${current}` so a price change re-reports the event
 * (new id = new notification), and the read state only covers ids the user has
 * actually seen.
 *
 * 已讀持久化 lives behind getReadSet / markRead / markAllRead under the
 * localStorage key 'pm.notify.read.v1'. Every storage touch is wrapped in
 * try/catch — a broken/full/blocked storage degrades to "everything unread",
 * it can never crash the app.
 */
import { isHit } from './watch.js'
import { recordBySku } from './history.js'
import { formatTWD } from './format.js'

// The localStorage key for the read-state id array (versioned: v1).
export const NOTIFY_READ_KEY = 'pm.notify.read.v1'

// Default 顯著降價 threshold (% off the history high) when neither the entry's
// threshold.min_drop_pct nor the caller's minDropPct option supplies one.
export const DEFAULT_MIN_DROP_PCT = 10

// The last observed date of a history record: the newest series point's
// observed_at, falling back to the record's last_seen. '' when neither exists
// (the UI then hides the meta date line — honest, never a faked date).
function lastDateText(record) {
  if (!record || typeof record !== 'object') return ''
  const series = Array.isArray(record.series) ? record.series : []
  for (let i = series.length - 1; i >= 0; i -= 1) {
    const at = series[i] && series[i].observed_at
    if (typeof at === 'string' && at) return at.slice(0, 10) // YYYY-MM-DD
  }
  if (typeof record.last_seen === 'string' && record.last_seen) {
    return record.last_seen.slice(0, 10)
  }
  return ''
}

// The amount line per event type: hit → the target reached; drop → the % off
// the high; low → the all-time-low price. All money through formatTWD (SSOT).
function amountFor(type, record, entry) {
  if (type === 'hit') {
    const target = entry && entry.threshold ? entry.threshold.target : null
    return target != null ? `目標 $${formatTWD(target)}` : ''
  }
  if (type === 'drop') {
    const pct = record.drop_pct_from_high
    return pct != null && Number.isFinite(pct) ? `自高點降幅 ${pct}%` : ''
  }
  // low
  const low = record.low != null ? record.low : record.current
  return low != null ? `歷史新低 $${formatTWD(low)}` : ''
}

// One event object, or null when the rule is not satisfied / not derivable.
function eventFor(entry, record, type, minDropPct) {
  if (type === 'hit') {
    const target = entry.threshold && entry.threshold.target != null ? entry.threshold.target : null
    if (!isHit(record.current, target)) return null
  }
  if (type === 'drop') {
    const pct = record.drop_pct_from_high
    const floor =
      entry.threshold && entry.threshold.min_drop_pct != null
        ? entry.threshold.min_drop_pct
        : minDropPct
    if (pct == null || !Number.isFinite(pct) || pct < floor) return null
  }
  if (type === 'low' && record.at_all_time_low !== true) return null

  const current = record.current
  return {
    // Price change = new event = re-report (the id carries the current price).
    id: `${entry.sku}:${type}:${current}`,
    sku: entry.sku,
    name: entry.name || (record && record.name) || '',
    type,
    amountText: amountFor(type, record, entry),
    dateText: lastDateText(record),
  }
}

/**
 * Derive the notification events for the current watchlist. Pure — no storage,
 * no reactivity, no DOM.
 * @param {Array<object>} watchItems raw watchlist entries ({ sku, name, threshold })
 * @param {object} [opts]
 * @param {number} [opts.minDropPct] default 顯著降價 threshold (%) when the entry
 *   carries no threshold.min_drop_pct of its own (default DEFAULT_MIN_DROP_PCT)
 * @returns {Array<object>} events { id, sku, name, type, amountText, dateText }
 *   (the `unread` flag is layered on by the caller from the read set)
 */
export function deriveNotifications(watchItems, opts = {}) {
  const list = Array.isArray(watchItems) ? watchItems : []
  const minDropPct =
    opts && opts.minDropPct != null && Number.isFinite(opts.minDropPct)
      ? opts.minDropPct
      : DEFAULT_MIN_DROP_PCT
  const events = []
  for (const entry of list) {
    if (!entry || entry.sku == null) continue
    const record = recordBySku(entry.sku)
    // HONEST BOUNDARY: no history record → no events (never invent one).
    if (!record || typeof record !== 'object') continue
    for (const type of ['hit', 'drop', 'low']) {
      const ev = eventFor(entry, record, type, minDropPct)
      if (ev) events.push(ev)
    }
  }
  return events
}

// ---- 已讀持久化 (read-state persistence) ------------------------------------

// Read the raw id array out of localStorage; ANY failure → [] (never throws).
function readIds() {
  try {
    const raw = globalThis.localStorage.getItem(NOTIFY_READ_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}

// Persist the id array; ANY failure (quota / blocked storage) is swallowed —
// the read state degrades to in-memory, the app never crashes.
function writeIds(ids) {
  try {
    globalThis.localStorage.setItem(NOTIFY_READ_KEY, JSON.stringify(ids))
    return true
  } catch {
    return false
  }
}

/**
 * The read-state as a Set of event ids. Broken storage → an empty Set
 * (everything reads as unread), never a crash.
 * @returns {Set<string>}
 */
export function getReadSet() {
  return new Set(readIds())
}

/**
 * Mark one event id read (idempotent). @returns {boolean} whether the write
 * to storage succeeded (false only when storage is broken — state still counts).
 */
export function markRead(id) {
  if (id == null) return false
  const ids = readIds()
  if (ids.includes(id)) return true // already read — no write needed
  return writeIds([...ids, id])
}

/**
 * Mark every given id read in ONE write (the 全部標為已讀 action).
 * @param {Array<string>} ids
 * @returns {boolean} whether the write succeeded
 */
export function markAllRead(ids) {
  const list = Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []
  if (!list.length) return true // nothing to do — not a failure
  const merged = [...new Set([...readIds(), ...list])]
  return writeIds(merged)
}