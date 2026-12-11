// new-filters.js 的 vitest 覆蓋（#84）：onlySale＋三種排序＋邊界（空清單、null 欄位）。
import { describe, it, expect } from 'vitest'
import {
  defaultNewFilters,
  applyNewFilters,
  countActiveNewFilters,
} from '../../src/lib/new-filters.js'

const IT = (o = {}) => ({
  sku: 'n1',
  name: '新品',
  tag: '食品',
  current: 100,
  high: 100,
  drop_pct_from_high: 0,
  first_seen: '2026-12-01',
  ...o,
})

describe('applyNewFilters', () => {
  it('null/非陣列 → 空陣列', () => {
    expect(applyNewFilters(null, null)).toEqual([])
    expect(applyNewFilters([], defaultNewFilters())).toEqual([])
  })
  it('預設條件 → 原清單（新陣列、不改輸入）', () => {
    const src = [IT({ sku: 'a' }), IT({ sku: 'b' })]
    const out = applyNewFilters(src, defaultNewFilters())
    expect(out).not.toBe(src)
    expect(out.map((i) => i.sku)).toEqual(['a', 'b'])
  })
  it('onlySale：降價 > 0 才留（原價/無高價排除）', () => {
    const src = [
      IT({ sku: 'sale', current: 80, high: 100 }),
      IT({ sku: 'full', current: 100, high: 100 }),
      IT({ sku: 'nohigh', current: 90, high: null }),
    ]
    const out = applyNewFilters(src, { ...defaultNewFilters(), onlySale: true })
    expect(out.map((i) => i.sku)).toEqual(['sale'])
  })
  it('onlySale：輸入未動', () => {
    const src = [IT({ sku: 'sale', current: 80, high: 100 }), IT({ sku: 'full' })]
    applyNewFilters(src, { ...defaultNewFilters(), onlySale: true })
    expect(src.map((i) => i.sku)).toEqual(['sale', 'full'])
  })
  it('排序：省最多（降價金額降）', () => {
    const src = [
      IT({ sku: 's1', current: 90, high: 100 }), // 省 10
      IT({ sku: 's2', current: 50, high: 100 }), // 省 50
      IT({ sku: 's3', current: 70, high: 100 }), // 省 30
    ]
    const out = applyNewFilters(src, { ...defaultNewFilters(), sort: 'savings' })
    expect(out.map((i) => i.sku)).toEqual(['s2', 's3', 's1'])
  })
  it('排序：折扣最深（drop_pct_from_high 降、null 排最後）', () => {
    const src = [
      IT({ sku: 'd1', drop_pct_from_high: 10 }),
      IT({ sku: 'd2', drop_pct_from_high: 35 }),
      IT({ sku: 'd3', drop_pct_from_high: null }),
    ]
    const out = applyNewFilters(src, { ...defaultNewFilters(), sort: 'discount' })
    expect(out.map((i) => i.sku)).toEqual(['d2', 'd1', 'd3'])
  })
  it('排序：最新上架（first_seen 降）', () => {
    const src = [
      IT({ sku: 'old', first_seen: '2026-11-01' }),
      IT({ sku: 'new', first_seen: '2026-12-10' }),
      IT({ sku: 'mid', first_seen: '2026-12-01' }),
    ]
    const out = applyNewFilters(src, { ...defaultNewFilters(), sort: 'newest' })
    expect(out.map((i) => i.sku)).toEqual(['new', 'mid', 'old'])
  })
  it('sort＋onlySale 組合', () => {
    const src = [
      IT({ sku: 'a', current: 100, high: 100, drop_pct_from_high: 50 }),
      IT({ sku: 'b', current: 60, high: 100, drop_pct_from_high: 10 }),
      IT({ sku: 'c', current: 70, high: 100, drop_pct_from_high: 90 }),
    ]
    const out = applyNewFilters(src, { ...defaultNewFilters(), onlySale: true, sort: 'discount' })
    // a 原價上架被排除；b/c 降價留；折扣最深 c(90) > b(10)
    expect(out.map((i) => i.sku)).toEqual(['c', 'b'])
  })
})

describe('countActiveNewFilters', () => {
  it('預設/null → 0；onlySale → 1；sort 不計', () => {
    expect(countActiveNewFilters(defaultNewFilters())).toBe(0)
    expect(countActiveNewFilters(null)).toBe(0)
    expect(countActiveNewFilters({ ...defaultNewFilters(), onlySale: true })).toBe(1)
    expect(countActiveNewFilters({ ...defaultNewFilters(), sort: 'newest' })).toBe(0)
  })
})