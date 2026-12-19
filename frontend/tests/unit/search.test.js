// search.js 的 vitest 覆蓋（#101）：品名模糊比對（不區分大小寫）＋
// 全庫 catalog / MVM tabs 兩種資料形的過濾純函數。
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { matchSearch, filterCatalog, filterMvmTabs } from '../../src/lib/search.js'
import MobileApp from '../../src/components/mobile/MobileApp.vue'

const P = (o = {}) => ({ sku: 's', name: '商品', ...o })

describe('matchSearch', () => {
  it('空/query 為空白 → true（不過濾）', () => {
    expect(matchSearch({ name: 'anything' }, '')).toBe(true)
    expect(matchSearch({ name: 'anything' }, '   ')).toBe(true)
    expect(matchSearch({ name: 'anything' }, null)).toBe(true)
    expect(matchSearch({ name: 'anything' }, undefined)).toBe(true)
  })
  it('品名子字串比對（部分字串命中）', () => {
    expect(matchSearch({ name: '統一發票護貝膜' }, '護貝')).toBe(true)
    expect(matchSearch({ name: '統一發票護貝膜' }, '統一')).toBe(true)
    expect(matchSearch({ name: '統一發票護貝膜' }, '護貝膜x')).toBe(false)
  })
  it('不區分大小寫', () => {
    expect(matchSearch({ name: 'Costco 堅果' }, 'COSTCO')).toBe(true)
    expect(matchSearch({ name: 'costco nuts' }, 'NutS')).toBe(true)
  })
  it('null-safe：name 缺失 → 不命中（除非 query 空）', () => {
    expect(matchSearch(null, 'a')).toBe(false)
    expect(matchSearch(undefined, 'a')).toBe(false)
    expect(matchSearch({ name: 'x' }, '')).toBe(true)
  })
})

describe('filterCatalog', () => {
  const items = () => [
    P({ sku: 1, name: '統一發票護貝膜' }),
    P({ sku: 2, name: 'COSTCO 堅果組合' }),
    P({ sku: 3, name: '沐浴乳' }),
  ]
  it('query 空白 → 原清單全部保留', () => {
    expect(filterCatalog(items(), '')).toHaveLength(3)
    expect(filterCatalog(items(), '  ')).toHaveLength(3)
  })
  it('關鍵字只留品名命中的項目', () => {
    const got = filterCatalog(items(), '護貝')
    expect(got).toHaveLength(1)
    expect(got[0].sku).toBe(1)
  })
  it('大小寫不敏感的跨語關鍵字', () => {
    expect(filterCatalog(items(), 'costco')).toHaveLength(1)
  })
  it('無命中 → 空陣列；非陣列輸入 → 空陣列', () => {
    expect(filterCatalog(items(), '不可能存在的名字')).toHaveLength(0)
    expect(filterCatalog(null, 'x')).toHaveLength(0)
  })
  it('不改動原陣列', () => {
    const orig = items()
    filterCatalog(orig, '護貝')
    expect(orig).toHaveLength(3)
  })
})

describe('filterMvmTabs', () => {
  const tabs = () => [
    { tab_id: 'a', label: '檔期A', products: [P({ sku: 1, name: '統一發票護貝膜' }), P({ sku: 2, name: '沐浴乳' })] },
    { tab_id: 'b', label: '檔期B', products: [P({ sku: 3, name: 'COSTCO 堅果' })] },
  ]
  it('query 空白 → tabs 原樣（products 全保留）', () => {
    const got = filterMvmTabs(tabs(), '')
    expect(got[0].products).toHaveLength(2)
    expect(got[1].products).toHaveLength(1)
  })
  it('每個檔期內的 products 各自模糊比對', () => {
    const got = filterMvmTabs(tabs(), '護貝')
    expect(got).toHaveLength(2) // 檔期骨架保留
    expect(got[0].products).toHaveLength(1)
    expect(got[0].products[0].sku).toBe(1)
    expect(got[1].products).toHaveLength(0)
  })
  it('null-safe：缺 products 的檔期不炸', () => {
    const got = filterMvmTabs([{ tab_id: 'x' }, null], 'a')
    expect(got).toHaveLength(2)
    expect(got[0].products).toEqual([])
  })
  it('非陣列輸入 → 空陣列', () => {
    expect(filterMvmTabs(null, 'x')).toEqual([])
  })
})

describe('MobileApp 頂欄搜尋 — 輸入關鍵字即時過濾清單 (#101)', () => {
  const mountShell = () => mount(MobileApp)

  it('全部 tab：type 關鍵字 → 清單只剩品名命中項', async () => {
    const w = mountShell()
    await w.findAll('.m-tab')[3].trigger('click') // 全部 tab
    const input = w.find('.m-search')
    expect(input.exists()).toBe(true)
    await w.find('[data-seg="online"]').trigger('click') // 線上 mode = 全庫，避免 mode 遮蔽
    const countBefore = w.find('[data-cat-count]').text()
    await input.setValue('鑽石')
    // 計數條即時收縮（5,356→210 筆賣場可購的計數变化），且畫出的卡全命中品名
    expect(w.find('[data-cat-count]').text()).not.toBe(countBefore)
    const names = w.findAll('.m-cat-name').map((n) => n.text())
    expect(names.length).toBeGreaterThan(0)
    expect(names.every((t) => t.includes('鑽石'))).toBe(true)
  })

  it('清空關鍵字 → 計數還原（不過濾）', async () => {
    const w = mountShell()
    await w.findAll('.m-tab')[3].trigger('click')
    const countBefore = w.find('[data-cat-count]').text()
    const input = w.find('.m-search')
    await input.setValue('鑽石')
    expect(w.find('[data-cat-count]').text()).not.toBe(countBefore)
    await input.setValue('')
    expect(w.find('[data-cat-count]').text()).toBe(countBefore)
  })
})