// catalog-filters.js — 全部頁（#50）的漏斗篩選純函數。
//
// 設計（issue #84 規格，2026-12-11 確認）：
// - 排序：折扣深→淺（zheOfCatalog 升、無折扣/算不出排最後）/ 省最多（discount 降、
//   null 排最後）/ 價格低→高 / 價格高→低（price null 一律排最後）。
// - #105（決策 2026-12-20）：預設排序＝折扣深度降序 discountDepthOf：
//   savings=(base−price)/base，price<base 才算折扣；無折扣＝0 排後、同值價格升序。
// - 價格區間 chips：<$500 / $500~$2,000 / $2,000~$10,000 / >$10,000。
//   邊界慣例（下含上開，最後一帶含 10,000）：p<500；500≤p<2000；2000≤p≤10000；p>10000。
//   price 為 null/非數字 → 不歸任何區間（有勾區間時被排除）。
// - 三個 toggle：只顯示有特價（discount>0）/ 只顯示有庫存（stock==='inStock'）/
//   隱藏無定價品項（price==null）。
// - 類別篩選不做（catalog.json 無 cat 欄位，需 sku→tag 串接，留待後續）。
//
// 一律不改傳入的陣列/物件（copy-then-sort，與 newarrivals.js 同慣例）。

import { zheOfCatalog } from './catalog.js'

/** 預設篩選值（全部關卡＝不篩選；#105：sort 預設 'depth'＝折扣深度降序）。 */
export function defaultCatalogFilters() {
  return { sort: 'depth', priceBands: [], onlySale: false, onlyInStock: false, hideNoPrice: false }
}

/**
 * 價格區間：'lt500' | '500to2000' | '2000to10000' | 'gt10000' | null（無定價）。
 * 邊界：下含上開；$10,000 歸 2000to10000（>10,000 才是 gt10000）。
 */
export function catalogPriceBandOf(product) {
  const p = product && product.price
  if (typeof p !== 'number' || !isFinite(p)) return null
  if (p < 500) return 'lt500'
  if (p < 2000) return '500to2000'
  if (p <= 10000) return '2000to10000'
  return 'gt10000'
}

function priceSortKey(p) {
  const v = p && p.price
  return typeof v === 'number' && isFinite(v) ? v : null
}

function savingsSortKey(p) {
  const d = p && p.discount
  return typeof d === 'number' && isFinite(d) ? d : null
}

// 數值寬容讀取：number 原樣回傳；數字字串 parse；其餘（null/''/'abc'）→ null。
// #105 註記：實測 catalog.json 的 price/basePrice 為 number 或 null，但決策預期
// 欄位可能是字串形態，兩種都吃，免得更動資料檔。
function toNum(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    return isFinite(n) ? n : null
  }
  return null
}

/**
 * #105 折扣深度：savings=(base−price)/base。price<base 才有折扣（>0）；
 * 無折扣（price≥base）或算不出（null/非法/base≤0）→ 0（排序時排後）。
 */
export function discountDepthOf(product) {
  const price = toNum(product && product.price)
  const base = toNum(product && product.basePrice)
  if (price === null || base === null || base <= 0 || price <= 0) return 0
  if (price >= base) return 0
  return (base - price) / base
}

/**
 * 套用到商品清單（純函數，回傳新陣列）。呼叫端先做過 mode（賣場/線上）過濾再傳進來。
 * @param {Array} products 全庫清單（null/非陣列 → 空）
 * @param {Object} filters { sort, priceBands, onlySale, onlyInStock, hideNoPrice }
 * @returns {Array} 篩選＋排序後的新陣列；不修改輸入。
 */
export function applyCatalogFilters(products, filters) {
  const list = Array.isArray(products) ? products : []
  const f = filters && typeof filters === 'object' ? filters : {}

  let out = list.slice() // 一律回傳新陣列，不改輸入
  if (f.hideNoPrice === true) out = out.filter((p) => p && p.price != null)

  const bands = Array.isArray(f.priceBands) ? f.priceBands : []
  if (bands.length) {
    out = out.filter((p) => {
      const b = catalogPriceBandOf(p)
      return b !== null && bands.includes(b)
    })
  }

  if (f.onlySale === true) {
    out = out.filter((p) => p && typeof p.discount === 'number' && isFinite(p.discount) && p.discount > 0)
  }
  if (f.onlyInStock === true) {
    out = out.filter((p) => p && p.stock === 'inStock')
  }

  if (f.sort === 'discount') {
    // 折扣深→淺：zheOfCatalog 升序（折數越低越深）；無折扣/算不出（null）排最後。
    out = [...out].sort((a, b) => {
      const za = zheOfCatalog(a)
      const zb = zheOfCatalog(b)
      if (za === null && zb === null) return 0
      if (za === null) return 1
      if (zb === null) return -1
      return za - zb
    })
  } else if (f.sort === 'savings') {
    // 省最多：discount 降序；null 排最後。
    out = [...out].sort((a, b) => {
      const da = savingsSortKey(a)
      const db = savingsSortKey(b)
      if (da === null && db === null) return 0
      if (da === null) return 1
      if (db === null) return -1
      return db - da
    })
  } else if (f.sort === 'priceAsc' || f.sort === 'priceDesc') {
    const sign = f.sort === 'priceAsc' ? 1 : -1
    out = [...out].sort((a, b) => {
      const pa = priceSortKey(a)
      const pb = priceSortKey(b)
      if (pa === null && pb === null) return 0
      if (pa === null) return 1 // null 價格一律排最後（兩個方向都是）
      if (pb === null) return -1
      return (pa - pb) * sign
    })
  } else if (f.sort === 'depth') {
    // #105：折扣深度降序；同深度以價格升序 tie-break（null 價格排最後）。
    out = [...out].sort((a, b) => {
      const da = discountDepthOf(a)
      const db = discountDepthOf(b)
      if (da !== db) return db - da
      const pa = priceSortKey(a)
      const pb = priceSortKey(b)
      if (pa === null && pb === null) return 0
      if (pa === null) return 1
      if (pb === null) return -1
      return pa - pb
    })
  }
  return out
}

/** 啟用中的條件組數（badge 用）。sort 是排序不是條件，不計入。 */
export function countActiveCatalogFilters(filters) {
  const f = filters && typeof filters === 'object' ? filters : {}
  let n = 0
  if (Array.isArray(f.priceBands) && f.priceBands.length) n++
  if (f.onlySale === true) n++
  if (f.onlyInStock === true) n++
  if (f.hideNoPrice === true) n++
  return n
}