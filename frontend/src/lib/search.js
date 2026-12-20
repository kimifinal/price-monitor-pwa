/**
 * search.js — 頂欄搜尋的純過濾函數（#101）。
 *
 * 品名模糊比對：子字串命中、不區分大小寫；query 空白時原樣保留清單。
 * 兩種資料形各一個函數，供 MobileApp.vue 在 prop 層過濾：
 *   • 全部 tab：CatalogMobile 收 `catalog` 陣列 → filterCatalog。
 *   • 特價 tab：MvmMobileCatalog 收 `tabs`（每檔期帶 products）→ filterMvmTabs
 *     （檔期骨架保留，只過濾各檔期內的 products）。
 * 全部 PURE + null-safe（malformed row 不炸 render）。
 */

/**
 * 單一 item 的品名是否命中 query。null-safe：name 缺失時不命中。
 * @param {object|string} item — catalog item 或任意帶 name 的物件
 * @param {string} query — 使用者輸入（trim 後比對；空白 → 恒命中）
 * @returns {boolean}
 */
export function matchSearch(item, query) {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return true
  const name = String(item?.name ?? '').toLowerCase()
  return name.includes(q)
}

/**
 * 全庫 catalog 的品名模糊過濾。query 空白 → 回原陣列內容（新陣列，不改原陣列）。
 * @param {Array<object>} catalog
 * @param {string} query
 * @returns {Array<object>}
 */
export function filterCatalog(catalog, query) {
  if (!Array.isArray(catalog)) return []
  const q = String(query ?? '').trim()
  if (!q) return catalog.slice()
  return catalog.filter((p) => matchSearch(p, q))
}

/**
 * MVM 檔期 tabs 的品名模糊過濾：檔期骨架（tab_id/label/...）全保留，
 * 只過濾各檔期內的 products。缺 products 的檔期視為空 products。
 * @param {Array<object>} tabs
 * @param {string} query
 * @returns {Array<object>}
 */
export function filterMvmTabs(tabs, query) {
  if (!Array.isArray(tabs)) return []
  const q = String(query ?? '').trim()
  if (!q) return tabs.slice()
  return tabs.map((t) => {
    const products = Array.isArray(t?.products) ? t.products : []
    return { ...(t || {}), products: products.filter((p) => matchSearch(p, q)) }
  })
}

/**
 * #115：搜尋後決定 MVM 檔期要不要自動跳轉。PURE、null-safe、不 mutate 輸入：
 *   • query 空白 → null（不跳，行為不變）
 *   • 目前選中檔期有命中 → null（不跳）
 *   • 目前檔期 0 命中且其他檔期有命中 → 首個有命中檔期的 tab_id（骨架順序）
 *   • 所有檔期 0 命中 → null（不跳，行為不變）
 * @param {Array<object>} tabs — 檔期骨架（products 為過濾後形；filterMvmTabs 產物）
 * @param {string} selectedTabId — 目前選中檔期的 tab_id
 * @param {string} query — 搜尋 query
 * @returns {string|null} 要跳去的 tab_id；null = 不跳
 */
export function resolveMvmJump(tabs, selectedTabId, query) {
  if (!Array.isArray(tabs)) return null
  const q = String(query ?? '').trim()
  if (!q) return null
  const hits = (t) => (Array.isArray(t?.products) ? t.products.length : 0)
  const current = tabs.find((t) => t && t.tab_id === selectedTabId)
  if (current && hits(current) > 0) return null
  const target = tabs.find((t) => hits(t) > 0)
  return target && target.tab_id ? target.tab_id : null
}
