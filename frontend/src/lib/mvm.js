/**
 * mvm.js — the MVM 檔期目錄 data + pure render helpers.
 *
 * The catalog (MvmCatalog.vue / MvmProductCard.vue) is a PURE renderer: it
 * never re-derives a price or a discount. The one source of truth is the
 * OFFLINE-BAKED snapshot `src/data/mvm.json`, baked DAILY by
 * `scripts/refresh_mvm.py` (#96: CMS v3 檔期 menu/body + search API 價格；
 * 賣場限定檔期價格仍需 vision 手動，缺口記在 manifest daily.gaps), so the
 * catalog renders the 檔期 with ZERO network — fully offline-safe for the PWA
 * (mirrors how history.js bakes+loads the 比價 snapshot).
 *
 * Data shape (backend SSOT):
 *   tabs[].{ tab_id, label, period, n_products, description, price_type,
 *            products: [{ sku, name, cat, type, orig, promo, discount, note? }] }
 *   price_types: { online_only | store_online_diff | store_only:
 *                 { label, badge, meaning } }
 *
 * Two real quirks of the baked data (handled here, not in the template):
 *  • A tab's `n_products` may be a non-integer note (e.g. "~10 (已於前次抓取)")
 *    or 0. Those are not a real count → the UI shows "N/A" (never an em-dash —
 *    sloplint gate 19).
 *  • A product's `orig`/`discount` may be null (秤賣 / 特例品項) → the card
 *    shows "N/A" for the missing figure (gate 19).
 *
 *  • A product's `type` may be a sub-variant the global `price_types` map does
 *    not key directly (e.g. "store_only_weight", "store_only_special"). The
 *    badge falls back to the "store_only" base so a sub-variant never renders
 *    empty.
 */
import mvmData from '../data/mvm.json'
// #56:「線上」列序列＝每日目錄價觀測（costco-history，與 history.js recordBySku 同源）
// ＋MVM 檔期點合併。build-time import（與 history.js 同一模式），零網路。
import costcoHistoryData from '../data/costco-history.json'
// #135: live-first — master 最新 bake/snapshot（live-data bootstrap 填入的 slot）
// 優先；bundled import 降為離線 fallback。slot 無值時行為與純 bundled 完全相同。
import { resolveMvmSource, resolveHistorySource } from './live-data.js'
// TWD grouping lives in ONE place (format.js, issue #25). The warm mobile card
// shows a "$" sign (the mockup), so it reuses formatTWD for the 千分位 grouping
// and prefixes "$" itself — grouping stays single-source, no second formatter.
import { formatTWD } from './format.js'

/**
 * The catalog snapshot — #135 live-first：master 最新 bake（live-data slot）
 * 有值時讀它，否則回落 bundled mvm.json（離線 fallback）。仍是 pure +
 * synchronous：讀 slot 讓 computed 裡的呼叫建立 reactive tracking（App /
 * MobileApp 以 computed 包這呼叫），bootstrap 換來源時整個目錄自動更新，
 * 不需要 async dance。
 * @returns {{ tabs: Array<object>, campaigns: Array<object>, priceTypes: object<string,object>, sourceDate: string }}
 */
export function loadMvmCatalog() {
  const src = resolveMvmSource(mvmData)
  // Normalize so EVERY 檔期 carries a `products` array — a couple of empty 檔期 in
  // the snapshot have no `products` key at all. Downstream (the lazy grid +
  // isEmptyTab) then treats a missing-tab and an empty-tab identically.
  const rawTabs = Array.isArray(src.tabs) ? src.tabs : []
  // #137: hero 活動 — top-level `campaigns[]` 獨立區塊（**不進 tabs[]**：現有
  // MVM 消費者與對 tabs 的斷言零差異）。與 tabs 同款正規化：非 object 元素丟
  // 棄、products 補齊；舊 bake 無此 key → []（零差異）。#135 live-first：live
  // payload 帶 campaigns 時同源讀到，不需新 fetch 邏輯。
  const rawCampaigns = Array.isArray(src.campaigns) ? src.campaigns : []
  return {
    // #135 gate 19：live 來源的 tabs 可能混進 null/字串等非 object 元素——下面的
    // map 會讀 t.products，單一 null 元素就能讓 computed 在 render 期 throw
    // （App.vue 白畫面）。非 object 元素直接丟棄：序列變短而非崩潰。
    tabs: rawTabs
      .filter((t) => t && typeof t === 'object')
      .map((t) =>
        t.products == null
          ? { ...t, products: [] }
          : Array.isArray(t.products)
            ? t
            : { ...t, products: [] },
      ),
    priceTypes: src.price_types || {},
    sourceDate: src.source_date || '',
    campaigns: rawCampaigns
      .filter((c) => c && typeof c === 'object')
      .map((c) =>
        c.products == null
          ? { ...c, products: [] }
          : Array.isArray(c.products)
            ? c
            : { ...c, products: [] },
      ),
  }
}

/**
 * Which tab is active on mount. `initialTab` wins when it names a real tab;
 * otherwise the first tab that actually carries products (an empty tab should
 * not own the first screen); else the very first tab.
 * @param {Array<object>} tabs
 * @param {string} [initialTab]
 * @returns {string} a tab_id
 */
export function defaultActiveTab(tabs, initialTab) {
  const list = Array.isArray(tabs) ? tabs : []
  if (initialTab && list.some((t) => t && t.tab_id === initialTab)) return initialTab
  const firstWithProducts = list.find((t) => t && Array.isArray(t.products) && t.products.length > 0)
  const chosen = firstWithProducts || list[0] || { tab_id: '' }
  return chosen.tab_id
}

/**
 * #96: which tab is active on mount, PERIOD-AWARE — the first 檔期 that is
 * still OPEN today (isPeriodExpired via activePeriods) AND carries products,
 * so an ended 檔期 stops owning the first screen and a new live 檔期 takes
 * over automatically. `initialTab` still wins (an explicit choice). When every
 * 檔期 is expired (or none is live-with-products), falls back to
 * defaultActiveTab's old rule so the page still opens something. `refDate` is
 * injectable so a test can pin "today" without waiting a real day.
 * #137: optional `campaigns` — when NO MVM 檔期 is open-with-products today,
 * the first screen yields to a live hero campaign (#12 優先序：有效檔期 >
 * 有效 hero 活動；hero 同守 #96 MF-1 未開始規則與有品項規則)。不傳 →
 * 行為與 #137 前完全相同（向後相容）。
 * @param {Array<object>} tabs
 * @param {string} [initialTab]
 * @param {Date} [refDate]
 * @param {Array<object>} [campaigns] #137: hero campaigns (loadMvmCatalog().campaigns)
 * @returns {string} a tab_id
 */
export function defaultActiveTabForToday(tabs, initialTab, refDate, campaigns) {
  const list = Array.isArray(tabs) ? tabs : []
  // #137: initialTab 也可以是 hero 活動（搜尋跳轉／deep link）——只認 active
  // 的（過期/無期間的不認，落回下面的優先序）。
  const camps = activeHeroCampaigns(campaigns, refDate)
  if (
    initialTab &&
    (list.some((t) => t && t.tab_id === initialTab) ||
      camps.some((c) => c && c.tab_id === initialTab))
  )
    return initialTab
  const ref = refDate instanceof Date ? refDate : new Date()
  const today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate())
  // #96 MF-1: a 檔期 whose START is still in the future is not "open today" —
  // a pre-announced 檔期 must not own the first screen before it begins.
  // A date-less (unparseable) start keeps the never-expire semantics.
  const notYetStarted = (t) => {
    const start = parsePeriodStart(t && t.period)
    return !!start && new Date(start.year, start.month - 1, start.day) > today
  }
  const openToday = activePeriods(list, refDate).filter((t) => !notYetStarted(t))
  const live = openToday.find(
    (t) => t && Array.isArray(t.products) && t.products.length > 0,
  )
  if (live) return live.tab_id
  // #137/#12: 無 MVM 檔期 open-with-products → 首屏讓給有效的 hero 活動——
  // 與檔期同規則（#96 MF-1 未開始不搶首屏、無品項不搶）。camps 已由
  // activeHeroCampaigns 排除過期/無期間者。
  const campLive = camps
    .filter((c) => !notYetStarted(c))
    .find((c) => Array.isArray(c.products) && c.products.length > 0)
  if (campLive) return campLive.tab_id
  // Nothing open today: the old rule, but never over a not-yet-started 檔期
  // (an all-future pool leaves it empty, so '' is the honest answer) and never
  // over a #131 官方撤頁 removed 檔期 — a ghost placeholder must not own the
  // first screen just because every real 檔期 has ended.
  return defaultActiveTab(
    list.filter((t) => !notYetStarted(t) && !(t && t.removed)),
    '',
  )
}

/**
 * Discount % from orig→promo. Pure + null-safe: a missing orig (秤賣/特例) or a
 * null discount yields null so the card can show "N/A" instead of a bogus 0% or
 * "-0.0%". Rounds to one decimal — TWD money has no sub-unit, but the ratio is a
 * measurement, so one decimal (gate 64: a figure, not costume type).
 * @param {object} product
 * @returns {number|null} discount percent, or null when it cannot be computed
 */
export function discountPct(product) {
  if (!product || typeof product !== 'object') return null
  const orig = product.orig
  const discount = product.discount
  if (orig == null || orig <= 0 || discount == null) return null
  return Math.round((discount / orig) * 1000) / 10 // one decimal, no toFixed (gate AC1b)
}

/**
 * Colour tier for a discount %, via the design tokens (style.css):
 *   ≥25%   success (deep green)    · 15–25% good-deal (lighter green)
 *   <15%   text-2 (muted, "no special")   · null → low (no figure to colour).
 * The card only names the token class; the hex lives in style.css.
 * @param {number|null} pct
 * @returns {'high'|'mid'|'low'}
 */
export function discountTier(pct) {
  if (pct == null || Number.isNaN(pct)) return 'low'
  if (pct >= 25) return 'high'
  if (pct >= 15) return 'mid'
  return 'low'
}

/**
 * The count badge on a 檔期 tab. A real positive integer count renders as its
 * string; anything else (a ~note, 0, or missing) renders "N/A" — never an
 * em-dash (sloplint gate 19 forbids "—"; "N/A" keeps the count column tidy and
 * honest about "count not yet known").
 * @param {object} tab
 * @returns {string} count string or 'N/A'
 */
export function tabCountText(tab) {
  if (!tab || typeof tab !== 'object') return 'N/A'
  const n = tab.n_products
  return Number.isInteger(n) && n > 0 ? String(n) : 'N/A'
}

/** Whether a 檔期 tab has no products to render (drives the dimmed .tab-empty). */
export function isEmptyTab(tab) {
  return !tab || !Array.isArray(tab.products) || tab.products.length === 0
}

/**
 * Resolve a product's badge: its `type` looked up in `priceTypes`, falling back
 * to the "store_only" base for sub-variants the map does not key directly
 * (store_only_*). Returns the base key so the badge class + colour stay stable,
 * plus the label/meaning to render.
 * @param {object} product
 * @param {object<string,object>} priceTypes
 * @returns {{ key: string, label: string, meaning: string }}
 */
export function productBadge(product, priceTypes) {
  const types = priceTypes || {}
  const raw = product && product.type
  const key = raw && types[raw] ? raw : raw && types[raw.replace(/_(weight|special)$/, '')] ? raw.replace(/_(weight|special)$/, '') : 'store_only'
  const meta = types[key] || {}
  return { key, label: meta.label || key, meaning: meta.meaning || '' }
}

/**
 * Sort the active tab's products. `discount` (default) = deepest discount first;
 * `category` = grouped by class then name; `price` = highest promo first.
 * Null-safe: a product with no computable discount sinks to the bottom on the
 * discount sort (it loses the 0-vs-real comparison). Pure + non-mutating.
 * @param {Array<object>} products
 * @param {'discount'|'category'|'price'} [mode='discount']
 * @returns {Array<object>} a new, sorted array
 */
export function sortProducts(products, mode = 'discount') {
  const list = Array.isArray(products) ? products : []
  const out = [...list]
  if (mode === 'category') {
    out.sort((a, b) => {
      const byCat = String(a && a.cat || '').localeCompare(String(b && b.cat || ''))
      return byCat || String(a && a.name || '').localeCompare(String(b && b.name || ''))
    })
  } else if (mode === 'price') {
    out.sort((a, b) => (b && b.promo != null ? b.promo : 0) - (a && a.promo != null ? a.promo : 0))
  } else {
    out.sort((a, b) => (discountPct(b) || 0) - (discountPct(a) || 0))
  }
  return out
}

/** Filter a tab's products to one category, or keep all when `cat` is 'all'. */
export function filterByCategory(products, cat) {
  const list = Array.isArray(products) ? products : []
  if (!cat || cat === 'all') return list
  return list.filter((p) => p && p && p.cat === cat)
}

/** Distinct, sorted category names present in a tab's products (filter chips). */
export function categoriesOf(products) {
  const set = new Set()
  for (const p of Array.isArray(products) ? products : []) {
    if (p && p.cat) set.add(p.cat)
  }
  return Array.from(set).sort()
}

// ---------------------------------------------------------------------------
// Warm mobile shell (案 B / #49) — two NEW pure helpers for the MVM 檔期 view.
// Both stay PURE + null-safe (gate 19: missing figures read "N/A", never "—") so
// the warm card / catalog can render a line-icon heading without re-deriving a
// number in a template.
// ---------------------------------------------------------------------------

/**
 * The "約 X 折" 折扣個位 from orig→promo. Pure + null-safe: a missing/≤0 orig or
 * promo yields null so the card shows "N/A" instead of a bogus 0 折. TWD has no
 * minor unit, so the ratio is rounded to a whole 折 (one digit). 121/1000→1,
 * 329/349→9, 919/1149→8. No clamp: a promo over orig keeps its (unlikely) value.
 * @param {object} product
 * @returns {number|null} the 個位 折 (1..10+ normally), or null when uncomputable
 */
export function zheOf(product) {
  if (!product || typeof product !== 'object') return null
  const orig = product.orig
  const promo = product.promo
  if (orig == null || promo == null || !Number.isFinite(orig) || !Number.isFinite(promo) || orig <= 0 || promo <= 0) return null
  return Math.round((promo / orig) * 10)
}

// "到 MM/DD" from a period like "2026/10/26 ~ 11/20": the 結束日 is the LAST
// "~" segment, resolved to a calendar day (a bare "M/D" takes the start's year).
function startYearOf(period) {
  const first = String(period || '').split('~')[0].trim()
  // #96 MF-1: eat BOTH separators (dash-start bake "2026-11-30" and slash
  // "2026/11/30") so an ended 檔期 is never re-anchored to the eval year.
  const m = /(\d{4})\s*[-/]\s*(\d{1,2})\s*[-/]\s*(\d{1,2})/.exec(first)
  return m ? +m[1] : null
}
function toMDY(year, month, day) {
  if (!Number.isFinite(year)) return null
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  return { year, month, day }
}
function parsePeriodEnd(period, refYear) {
  if (!period || typeof period !== 'string') return null
  const endStr = String(period.split('~').pop().trim())
  const full = /^(\d{4})\s*[-/]\s*(\d{1,2})\s*[-/]\s*(\d{1,2})$/.exec(endStr)
  if (full) return toMDY(+full[1], +full[2], +full[3])
  const md = /^(\d{1,2})\s*\/\s*(\d{1,2})$/.exec(endStr)
  if (md) return toMDY(startYearOf(period) || refYear || new Date().getFullYear(), +md[1], +md[2])
  return null
}
const pad2 = (n) => String(n).padStart(2, '0')

/**
 * The MVM 檔期's short "MM/DD ~ MM/DD" range for the chip slider's lower line,
 * or "敬請期待" when the period has no parseable date. Kimi 2026-11-22: the
 * chip shows the full two-date range instead of "到 MM/DD", and a date-less 檔期
 * ("黑色購物週" / "網購星期一") reads "敬請期待", not blank. Pure + null-safe;
 * strips an optional leading "YYYY/" so "2026/10/26 ~ 11/22" → "10/26 ~ 11/22".
 * @param {object} [tab]
 * @returns {string} "MM/DD ~ MM/DD" or "敬請期待"
 */
export function periodShort(tab) {
  if (!tab || typeof tab !== 'object') return '敬請期待'
  const p = String(tab.period || '').trim()
  if (!p || p === 'N/A' || p === '敬請期待') return '敬請期待'
  return p.replace(/^\d{4}\s*\//, '')
}

// ---------------------------------------------------------------------------
// #56: 線上 (online) 歷史價格序列 — derived from the MVM 檔期 catalog.
// Each MVM product contributes two observed points (原價 at the 檔期 start, 促價
// at the 檔期 end) so the detail 線上 row can render a real curve instead of the
// "待補" placeholder. SKUs with no MVM data get null → the placeholder stands.
// ---------------------------------------------------------------------------

// 檔期 start "YYYY/MM/DD" (or "M/D" taking the period's leading year) → MDY,
// mirroring parsePeriodEnd on the leading half so dates stay single-sourced.
function parsePeriodStart(period) {
  if (!period || typeof period !== 'string') return null
  const first = String(period.split('~')[0].trim())
  const full = /^(\d{4})\s*[-/]\s*(\d{1,2})\s*[-/]\s*(\d{1,2})$/.exec(first)
  if (full) return toMDY(+full[1], +full[2], +full[3])
  const md = /^(\d{1,2})\s*\/\s*(\d{1,2})$/.exec(first)
  if (md) return toMDY(startYearOf(period) || new Date().getFullYear(), +md[1], +md[2])
  return null
}
function toIso(mdy) {
  if (!mdy) return null
  return `${mdy.year}-${pad2(mdy.month)}-${pad2(mdy.day)}`
}

/**
 * The 檔期 start + end as ISO "YYYY-MM-DD" (e.g. "2026-10-26" / "2026-11-22"),
 * reusing the period parse so online-series dates match 特價/折扣 logic. A side
 * that can't be parsed is null.
 * @param {object} [tab]
 * @returns {{start:(string|null),end:(string|null)}}
 */
export function periodStartEnd(tab) {
  const p = tab && typeof tab === 'object' ? tab.period : undefined
  return {
    start: toIso(parsePeriodStart(p)),
    end: toIso(parsePeriodEnd(p, new Date().getFullYear())),
  }
}

/**
 * The MVM 檔期 section header: `N 筆 · 檔期名 · MM/DD ~ MM/DD · 剩 K 天` (or
 * `N 筆 · 檔期名 · 敬請期待` when no date). Count is the number of items
 * actually listed — the SAME source the list renders from (#100: `n_products`
 * is a bake-time note, NOT used for counting); a non-object tab reads "N/A"
 * (gate 19, never "—"). The 到期日 range is
 * parsed from `period` via `periodShort`; `daysLeft` = end − today, clamped at 0
 * (a past 檔期 reads "剩 0 天"). `refDate` is injectable so a test pins "today"
 * without waiting a real day — the UI passes none and gets the live clock. A
 * tab whose period is not a date ("敬請期待") yields end "N/A", no 剩-clause
 * (null daysLeft), and text ending in "敬請期待".
 * @param {object} tab
 * @param {Date} [refDate]
 * @returns {{count:string,label:string,end:string,range:string,daysLeft:(number|null),text:string}}
 */
export function sectionHeader(tab, refDate) {
  const t = tab && typeof tab === 'object' ? tab : {}
  const ref = refDate instanceof Date ? refDate : new Date()

  // #100: the count is the number of items the list can actually render — the
  // SAME source the list renders from — so the title can never contradict the
  // list. `n_products` is a bake-time note and is deliberately NOT used for
  // counting (the data can carry n_products=40 with products=[]: the #100
  // contradiction). A non-object tab (malformed input) still reads "N/A"
  // (gate 19 forbids "—").
  const isTab = tab != null && typeof tab === 'object'
  const listed = isTab && Array.isArray(t.products) ? t.products.length : 0
  const count = isTab ? `${listed} 筆` : 'N/A'

  const end = parsePeriodEnd(t.period, ref.getFullYear())
  const endText = end ? `${pad2(end.month)}/${pad2(end.day)}` : 'N/A'
  const range = periodShort(t)

  let daysLeft = null
  if (end) {
    const endDay = new Date(end.year, end.month - 1, end.day)
    const today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate())
    daysLeft = Math.max(0, Math.round((endDay - today) / 86400000))
  }

  const label = t.label != null ? String(t.label) : 'N/A'
  const text =
    daysLeft == null
      ? `${count} · ${label} · ${range}`
      : `${count} · ${label} · ${range} · 剩 ${daysLeft} 天`

  return { count, label, end: endText, range, daysLeft, text }
}

/**
 * Whether a 檔期 has already ENDED: its parsed 結束日 (from `period`) is strictly
 * BEFORE `refDate` (defaults to today). A 檔期 with NO parseable end date
 * ("敬請期待" / blank) is NEVER expired, since an unknown / ongoing window cannot be
 * judged past. An 結束日 equal to today is still LIVE (not expired), so the day a
 * 檔期 runs is shown. Pure + null-safe (gate 19); reuses the existing
 * parsePeriodEnd / startYearOf / toMDY so the date math stays single-sourced.
 * @param {object} tab
 * @param {Date} [refDate]
 * @returns {boolean}
 */
export function isPeriodExpired(tab, refDate) {
  const ref = refDate instanceof Date ? refDate : new Date()
  const end = parsePeriodEnd(tab && tab.period, ref.getFullYear())
  if (!end) return false // a date-less / unparseable 檔期 is never "expired"
  const endDay = new Date(end.year, end.month - 1, end.day)
  const today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate())
  return endDay < today // strictly before today; 結束日 == today is still live
}

/**
 * The 檔期 to actually OFFER: drop ONLY the 已過期 ones (Kimi's ask, an expired
 * 檔期 is removed rather than shown) and the #131 官方撤頁 ones (CMS page 404 →
 * the bake marks the tab `removed: true`). Everything else stays, INCLUDING
 * empty-but-future 檔期: only expiration / removal filters, so an empty future
 * 檔期 is still a real 檔期 to open. The removal check matters because a
 * date-less 佔位檔期（「敬請期待」）would otherwise NEVER expire and keep a
 * ghost tab on the first screen. Pure + null-safe; reuses isPeriodExpired so
 * "today" stays injectable. Backward compatible: tabs without a `removed`
 * field behave exactly as before.
 * @param {Array<object>} tabs
 * @param {Date} [refDate]
 * @returns {Array<object>} a filtered copy (never mutates the input)
 */
export function activePeriods(tabs, refDate) {
  const list = Array.isArray(tabs) ? tabs : []
  return list.filter((t) => !(t && t.removed) && !isPeriodExpired(t, refDate))
}

/**
 * #137: the hero campaigns to PRESENT — drop the ended ones (isPeriodExpired,
 * the SAME source as MVM 檔期) and the #131 lesson defense: a hero entry with
 * NO parseable period is excluded HERE. isPeriodExpired returns false for
 * date-less entries (= never expires), so a hero bake that ever lost its
 * period would become a ghost chip — this filter rather drops it than keeps
 * it. (The backend eligibility rule already refuses to bake period-less
 * campaigns; this is the frontend's last line of defense.) Pure + null-safe;
 * never mutates the input.
 * @param {Array<object>} campaigns
 * @param {Date} [refDate]
 * @returns {Array<object>} a filtered copy
 */
export function activeHeroCampaigns(campaigns, refDate) {
  const list = Array.isArray(campaigns) ? campaigns : []
  const ref = refDate instanceof Date ? refDate : new Date()
  return list.filter(
    (c) =>
      c &&
      typeof c === 'object' &&
      !c.removed &&
      parsePeriodEnd(c.period, ref.getFullYear()) != null &&
      !isPeriodExpired(c, refDate),
  )
}

/**
 * The card's last line: `賣場 $X · 線上 $Y` for an online-eligible item (the 賣場
 * figure is the struck 原價, 線上 is the 促價), or `賣場 $X · 賣場 $Y` for a
 * store-only 檔期 (no 線上 price to compare). Pure + null-safe: a missing figure
 * reads "N/A" (no "—", gate 19), a "$" prefix on a real figure matches the
 * mockup, and grouping reuses formatTWD (the TWD SSOT). `tabPriceType` lets a
 * store-only 檔期 with typeless items resolve to the 賣場·賣場 form.
 * @param {object} product
 * @param {string} [tabPriceType]
 * @returns {string}
 */
export function priceLine(product, tabPriceType = '') {
  const p = product && typeof product === 'object' ? product : {}
  const type = p.type
  const storeOnly =
    /^store_only/.test(String(type || '')) ||
    (type == null && tabPriceType === 'store_only')
  const money = (n) => (n == null ? 'N/A' : '$' + formatTWD(n))
  const orig = p.orig
  const promo = p.promo
  if (storeOnly) {
    const a = orig != null ? orig : promo
    const b = promo != null ? promo : orig
    return `賣場 ${money(a)} · 賣場 ${money(b)}`
  }
  return `賣場 ${money(orig)} · 線上 ${money(promo)}`
}

// ---------------------------------------------------------------------------
// #56:「線上」(online) 歷史價格序列 per sku — 兩個真實來源合併：
//   (1) 每日目錄價序列：costco-history observations（與 history.js recordBySku
//       同一份 baked snapshot，build-time import）；
//   (2) MVM 檔期點：檔期開始 orig、檔期結束 promo（ISO dates via periodStartEnd）。
// 合併規則（使用者拍板）：依日期排序、同日去重——同日保留 MVM 檔期點；同日多筆
// 每日觀測時保留最新一筆。兩個來源皆空 → null，「線上」列保持誠實「待補」
// placeholder——絕不畫假曲線。「賣場」列（recordBySku）完全不動。
// ---------------------------------------------------------------------------

function isPrice(v) {
  return typeof v === 'number' && Number.isFinite(v)
}

let _onlineBySku = null
// #135: memo 失效鍵 — 記錄這份 memo 是從哪組 source 建的（bundled import 為
// 穩定 identity；live payload 換了 identity 就不同）。bootstrap 填入 slot 後
// 再呼叫時 source identity 變了 → 重建，不會拿舊 memo 冒充新資料。
let _onlineSrcMvm = null
let _onlineSrcHist = null
function buildOnlineRecordBySku() {
  const mvmSrc = resolveMvmSource(mvmData)
  const histSrc = resolveHistorySource(costcoHistoryData)
  if (_onlineBySku && _onlineSrcMvm === mvmSrc && _onlineSrcHist === histSrc) return _onlineBySku
  // 每個 sku 收集兩類真實點：campaign（MVM 檔期）＋ daily（每日目錄價觀測）。
  const map = new Map()
  const ensure = (key) => {
    let rec = map.get(key)
    if (!rec) {
      rec = { campaign: [], daily: [], priceTypes: new Set() }
      map.set(key, rec)
    }
    return rec
  }
  const catalog = loadMvmCatalog()
  const tabs = Array.isArray(catalog.tabs) ? catalog.tabs : []
  for (const tab of tabs) {
    if (!tab || typeof tab !== 'object') continue
    const { start, end } = periodStartEnd(tab)
    const products = Array.isArray(tab.products) ? tab.products : []
    for (const prod of products) {
      if (!prod || prod.sku == null) continue
      const rec = ensure(String(prod.sku))
      // 原價 at the 檔期 start, 促價 at the 檔期 end — only when the figure is a
      // real price (null / 特例 skipped, so no fabricated point).
      if (start && isPrice(prod.orig)) {
        rec.campaign.push({ observed_at: start, price: prod.orig, source: 'online', kind: 'orig' })
      }
      if (end && isPrice(prod.promo)) {
        rec.campaign.push({ observed_at: end, price: prod.promo, source: 'online', kind: 'promo' })
      }
      if (prod.type) rec.priceTypes.add(String(prod.type))
    }
  }
  // 每日目錄價觀測——#135: 與 history.js recordBySku 讀同一份 source（live
  // 優先、bundled fallback），不再直接讀 build-time import。
  const items = Array.isArray(histSrc?.items) ? histSrc.items : []
  for (const it of items) {
    if (!it || it.sku == null) continue
    const series = Array.isArray(it.series) ? it.series : []
    for (const p of series) {
      // 壞點（無價格）不進序列——與檔期點同一 gate，不造假數據。
      if (!p || !isPrice(p.price)) continue
      ensure(String(it.sku)).daily.push(p)
    }
  }
  const out = new Map()
  for (const [key, rec] of map) {
    // 合併＋排序＋同日去重：依日期分組，同日保留 MVM 檔期點；無檔期點時保留
    // 該日最新一筆每日觀測（observed_at 字串比較＝時間序）。
    const dayOf = (p) => String(p.observed_at || '').slice(0, 10)
    const byDay = new Map()
    const cellOf = (d) => {
      let cell = byDay.get(d)
      if (!cell) {
        cell = { campaign: [], daily: null }
        byDay.set(d, cell)
      }
      return cell
    }
    for (const p of rec.campaign) cellOf(dayOf(p)).campaign.push(p)
    for (const p of rec.daily) {
      const cell = cellOf(dayOf(p))
      if (!cell.daily || String(p.observed_at) > String(cell.daily.observed_at)) cell.daily = p
    }
    const series = []
    for (const d of [...byDay.keys()].sort()) {
      const cell = byDay.get(d)
      if (cell.campaign.length) series.push(...cell.campaign) // 同日：保留 MVM 檔期點
      else if (cell.daily) series.push(cell.daily)
    }
    if (series.length === 0) continue // 兩來源皆空 → placeholder，不是假曲線
    const prices = series.map((p) => p.price)
    const high = Math.max(...prices)
    const low = Math.min(...prices)
    const current = series[series.length - 1].price
    const dropPctFromHigh = high > 0 ? Math.round(((high - current) / high) * 1000) / 10 : 0
    out.set(key, {
      source: 'online',
      hasSeries: true,
      series,
      points: series.length,
      current,
      low,
      high,
      // snake_case to match detail.js's online-row reader + the #56 metric shape
      // (current / low / high / drop_pct_from_high / at_all_time_low).
      drop_pct_from_high: dropPctFromHigh,
      at_all_time_low: current <= low * 1.001,
      priceTypes: [...rec.priceTypes],
      note: '線上歷史序列（每日目錄價＋MVM 檔期點）',
    })
  }
  _onlineBySku = out
  _onlineSrcMvm = mvmSrc
  _onlineSrcHist = histSrc
  return out
}

/**
 * The 線上 (online) price record for a sku — 每日目錄價觀測（costco-history）＋
 * MVM 檔期點合併，或 null when the sku has neither source（placeholder stands）.
 * The result is memoized so repeated lookups are O(1).
 * @param {string|number|null} sku
 * @returns {object|null} an online record { source, hasSeries, series, points,
 *   current, low, high, drop_pct_from_high, at_all_time_low, priceTypes, note } or null
 */
export function onlineRecordBySku(sku) {
  if (sku == null) return null
  return buildOnlineRecordBySku().get(String(sku)) || null
}
