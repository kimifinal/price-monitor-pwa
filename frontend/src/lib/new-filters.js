// new-filters.js — 新品頁（#76）的漏斗篩選純函數。
//
// 設計（issue #84 規格，2026-12-11 確認）：
// - 頁面上的時段/類別 chips 保留現狀，不收進 sheet；sheet 只管：
//   排序（最新上架 / 省最多 / 折扣最深）＋「只顯示有特價的」toggle。
// - 「顯示網路獨家」不放：data/costco-history.json 的品項沒有 online/通路欄位
//   （inspect 結果：sku/name/tag/current/low/high/drop_pct_from_high/…），
//   沒有可用的資料來源，故省略並在 PR 回報。
// - 「有特價」沿用 newarrivals.js 的 savingsAmount()（降價金額 > 0），不另造公式。
// - 折扣最深＝drop_pct_from_high 降序（null/非數字排最後）。

import { savingsAmount, sortNew } from './newarrivals.js'

/** 預設篩選值（全部關卡＝不篩選）。 */
export function defaultNewFilters() {
  return { sort: '', onlySale: false }
}

function dropKey(it) {
  const d = it && it.drop_pct_from_high
  return typeof d === 'number' && isFinite(d) ? d : null
}

/**
 * 套用到新品清單（純函數，回傳新陣列）。呼叫端先做過時段/類別過濾再傳進來。
 * @param {Array} items 新品清單（null/非陣列 → 空）
 * @param {Object} filters { sort, onlySale }（null → 預設值）
 * @returns {Array} 篩選＋排序後的新陣列；不修改輸入。
 */
export function applyNewFilters(items, filters) {
  const list = Array.isArray(items) ? items : []
  const f = filters && typeof filters === 'object' ? filters : {}

  let out = list.slice() // 一律回傳新陣列，不改輸入
  if (f.onlySale === true) {
    out = out.filter((it) => it && savingsAmount(it) > 0)
  }

  if (f.sort === 'newest') {
    out = sortNew(out, 'newest')
  } else if (f.sort === 'savings') {
    // 省最多：savingsAmount 降序；算不出降價的排最後。
    out = [...out].sort((a, b) => {
      const sa = a ? savingsAmount(a) : 0
      const sb = b ? savingsAmount(b) : 0
      if (sa === sb) return 0
      return sb - sa
    })
  } else if (f.sort === 'discount') {
    // 折扣最深：drop_pct_from_high 降序；null 排最後。
    out = [...out].sort((a, b) => {
      const da = dropKey(a)
      const db = dropKey(b)
      if (da === null && db === null) return 0
      if (da === null) return 1
      if (db === null) return -1
      return db - da
    })
  }
  return out
}

/** 啟用中的條件組數（badge 用）。sort 是排序不是條件，不計入。 */
export function countActiveNewFilters(filters) {
  const f = filters && typeof filters === 'object' ? filters : {}
  return f.onlySale === true ? 1 : 0
}