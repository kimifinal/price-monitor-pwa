// deal-filters.js — 特價頁（#82/#84）的漏斗篩選純函數。
//
// 設計（issue #84 規格，2026-12-11 確認）：
// - 類別多選：products 的 cat 欄位（食品/家清/個護/家電/3C/家品/保健/服飾…）。
// - 折扣力度 bands：從 orig/promo 算折扣帶（≥8折 / 7-8折 / <7折），
//   promo 或 orig 為 null（或算不出折扣）歸「未標折扣」(none)。
//   用 zheOf 的整數折來分帶，與卡片上的「約 N 折」徽章同源，不另造一套。
// - 通路：type 欄位 online_only → 網路獨家；store_only* → 賣場限定；
//   store_online_diff → 線上有差異；null/其他 → 不歸任何通路（勾選通路時被排除）。
// - 排序：折扣深→淺（zheOf 升、未標折扣排最後）/ 省最多（discount 降、null 排最後）/
//   剩餘天數少→多（同檔期內所有品項共用同一個 daysLeft，為穩定排序＝維持原序；
//   品項本身沒有日期欄位，天數排序保留給未來品項層級的日期）。
//
// 一律不改傳入的陣列/物件（copy-then-sort，與 newarrivals.js 同慣例）。

import { zheOf } from './mvm.js'

/** 預設篩選值（全部關卡＝不篩選）。 */
export function defaultDealFilters() {
  return { cats: [], bands: [], channels: [], sort: '' }
}

/**
 * 折扣帶（band）：'ge8'（≥8折）| '7to8'（7–8折，含 7 折）| 'lt7'（<7折）| 'none'（未標折扣）。
 * zheOf 是整數折（原價/特價四捨五入），promo/orig 任一為 null 或算不出 → 'none'。
 */
export function dealBandOf(product) {
  if (!product) return 'none'
  const z = zheOf(product) // zheOf 吃 product 物件（orig/promo 在它裡面取）
  if (z == null) return 'none'
  if (z >= 8) return 'ge8'
  if (z >= 7) return '7to8'
  return 'lt7'
}

/**
 * 通路：'online'（網路獨家）| 'store'（賣場限定）| 'diff'（線上有差異）| null（其他/未標）。
 * store_only* 的變體（store_only_weight / store_only_special）一律歸 'store'。
 */
export function dealChannelOf(product) {
  const t = product && product.type
  if (t === 'online_only') return 'online'
  if (typeof t === 'string' && t.startsWith('store_only')) return 'store'
  if (t === 'store_online_diff') return 'diff'
  return null
}

function bandSortKey(p) {
  // 折扣深→淺：raw ratio 升序（折數越低越深）；算不出的排最後。
  if (!p) return Infinity
  const orig = p.orig
  const promo = p.promo
  if (typeof orig !== 'number' || !isFinite(orig) || orig <= 0) return Infinity
  if (typeof promo !== 'number' || !isFinite(promo) || promo <= 0) return Infinity
  return promo / orig
}

function savingsSortKey(p) {
  const d = p && p.discount
  return typeof d === 'number' && isFinite(d) ? d : null
}

/**
 * 套用到商品清單（純函數，回傳新陣列）。
 * @param {Array} products MvmMobileCatalog 的商品清單（null/非陣列 → 空）
 * @param {Object} filters { cats, bands, channels, sort }（null → 預設值）
 * @returns {Array} 篩選＋排序後的新陣列；不修改輸入。
 */
export function applyDealFilters(products, filters) {
  const list = Array.isArray(products) ? products : []
  const f = filters && typeof filters === 'object' ? filters : {}
  const cats = Array.isArray(f.cats) ? f.cats : []
  const bands = Array.isArray(f.bands) ? f.bands : []
  const channels = Array.isArray(f.channels) ? f.channels : []

  let out = list.slice() // 一律回傳新陣列，不改輸入（與 sortNew 同慣例）
  if (cats.length) out = out.filter((p) => p && cats.includes(p.cat))
  if (bands.length) out = out.filter((p) => bands.includes(dealBandOf(p)))
  // 勾了通路：沒有通路標記（channel null）的品項不歸任何一檔，被排除。
  if (channels.length) {
    out = out.filter((p) => {
      const c = dealChannelOf(p)
      return c !== null && channels.includes(c)
    })
  }

  if (f.sort === 'discount') {
    out = [...out].sort((a, b) => bandSortKey(a) - bandSortKey(b))
  } else if (f.sort === 'savings') {
    // 省最多：discount（省的金額）降序；null/非數字排最後。
    out = [...out].sort((a, b) => {
      const da = savingsSortKey(a)
      const db = savingsSortKey(b)
      if (da === null && db === null) return 0
      if (da === null) return 1
      if (db === null) return -1
      return db - da
    })
  }
  // 'days'（剩餘天數少→多）：同檔期內 daysLeft 一致，維持原序（見檔頭說明）。
  return out
}

/** 啟用中的條件組數（badge 用）。sort 是排序不是條件，不計入。 */
export function countActiveDealFilters(filters) {
  const f = filters && typeof filters === 'object' ? filters : {}
  let n = 0
  if (Array.isArray(f.cats) && f.cats.length) n++
  if (Array.isArray(f.bands) && f.bands.length) n++
  if (Array.isArray(f.channels) && f.channels.length) n++
  return n
}