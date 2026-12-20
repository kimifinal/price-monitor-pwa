// catalog-filters.js 的 vitest 覆蓋（#84）：價格區間邊界＋三 toggle＋四種排序。
import { describe, it, expect } from 'vitest'
import {
  defaultCatalogFilters,
  catalogPriceBandOf,
  applyCatalogFilters,
  countActiveCatalogFilters,
  discountDepthOf,
} from '../../src/lib/catalog-filters.js'

const C = (o = {}) => ({
  sku: 's1',
  name: 'n',
  price: 1000,
  basePrice: 1200,
  discount: 200,
  online_only: false,
  stock: 'inStock',
  ...o,
})

describe('catalogPriceBandOf', () => {
  it('邊界：下含上開，$10,000 歸 2000to10000', () => {
    expect(catalogPriceBandOf(C({ price: 499 }))).toBe('lt500')
    expect(catalogPriceBandOf(C({ price: 500 }))).toBe('500to2000')
    expect(catalogPriceBandOf(C({ price: 1999 }))).toBe('500to2000')
    expect(catalogPriceBandOf(C({ price: 2000 }))).toBe('2000to10000')
    expect(catalogPriceBandOf(C({ price: 10000 }))).toBe('2000to10000')
    expect(catalogPriceBandOf(C({ price: 10001 }))).toBe('gt10000')
  })
  it('price null/非數字 → null（不進任何區間）', () => {
    expect(catalogPriceBandOf(C({ price: null }))).toBeNull()
    expect(catalogPriceBandOf(C({ price: undefined }))).toBeNull()
    expect(catalogPriceBandOf(C({ price: 'abc' }))).toBeNull()
    expect(catalogPriceBandOf(null)).toBeNull()
  })
})

describe('applyCatalogFilters', () => {
  const items = () => [
    C({ sku: 'cheap', price: 300, basePrice: 400, discount: 100, stock: 'inStock' }),
    C({ sku: 'mid', price: 3000, basePrice: 4000, discount: 1000, stock: 'outOfStock' }),
    C({ sku: 'noprice', price: null, basePrice: null, discount: null, stock: 'inStock' }),
    C({ sku: 'sale0', price: 800, basePrice: 800, discount: 0, stock: 'inStock' }),
  ]

  it('null/非陣列 → 空陣列', () => {
    expect(applyCatalogFilters(null, null)).toEqual([])
    expect(applyCatalogFilters('x', {})).toEqual([])
  })
  it('預設條件 → 折扣深度降序（#105；新陣列、不改輸入）', () => {
    const src = items()
    const out = applyCatalogFilters(src, defaultCatalogFilters())
    expect(out).not.toBe(src)
    // #105 預設 sort='depth'：cheap/mid 同深度 0.25 → 價格升序 tie-break
    // cheap(300) < mid(3000)；無折扣組（depth 0）排後：sale0(800) 先、noprice(null) 最後。
    expect(out.map((p) => p.sku)).toEqual(['cheap', 'mid', 'sale0', 'noprice'])
    expect(src.map((p) => p.sku)).toEqual(['cheap', 'mid', 'noprice', 'sale0'])
  })
  it('hideNoPrice：price null 被隱藏', () => {
    const f = { ...defaultCatalogFilters(), hideNoPrice: true }
    expect(applyCatalogFilters(items(), f).map((p) => p.sku)).toEqual(['cheap', 'mid', 'sale0'])
  })
  it('價格區間多選：null 價格不進任何區間', () => {
    const f = { ...defaultCatalogFilters(), priceBands: ['lt500', '2000to10000'] }
    // cheap=300(lt500)、mid=3000(2000to10000)；noprice 無定價、sale0=800 不在勾選帶
    expect(applyCatalogFilters(items(), f).map((p) => p.sku)).toEqual(['cheap', 'mid'])
  })
  it('onlySale：discount > 0 才留', () => {
    const f = { ...defaultCatalogFilters(), onlySale: true }
    expect(applyCatalogFilters(items(), f).map((p) => p.sku)).toEqual(['cheap', 'mid'])
  })
  it('onlyInStock：stock===inStock 才留（#105 預設 depth 排序）', () => {
    const f = { ...defaultCatalogFilters(), onlyInStock: true }
    // depth：cheap 0.25 先；無折扣組 sale0(800) → noprice(null 排最後)
    expect(applyCatalogFilters(items(), f).map((p) => p.sku)).toEqual(['cheap', 'sale0', 'noprice'])
  })
  it('排序：價格低→高（null 排最後）', () => {
    const f = { ...defaultCatalogFilters(), sort: 'priceAsc' }
    expect(applyCatalogFilters(items(), f).map((p) => p.sku)).toEqual(['cheap', 'sale0', 'mid', 'noprice'])
  })
  it('排序：價格高→低（null 照樣排最後）', () => {
    const f = { ...defaultCatalogFilters(), sort: 'priceDesc' }
    expect(applyCatalogFilters(items(), f).map((p) => p.sku)).toEqual(['mid', 'sale0', 'cheap', 'noprice'])
  })
  it('排序：省最多（discount 降、null 排最後）', () => {
    const f = { ...defaultCatalogFilters(), sort: 'savings' }
    // mid:1000 > cheap:100 > sale0:0 > noprice:null
    expect(applyCatalogFilters(items(), f).map((p) => p.sku)).toEqual(['mid', 'cheap', 'sale0', 'noprice'])
  })
  it('排序：折扣深→淺（無定價/算不出排最後）', () => {
    const src = [
      C({ sku: 'deep', price: 300, basePrice: 600 }), // 5 折
      C({ sku: 'none', price: null, basePrice: null }), // 無定價
      C({ sku: 'shallow', price: 450, basePrice: 500 }), // 9 折
      C({ sku: 'mid8', price: 3000, basePrice: 3750 }), // 8 折
    ]
    const f = { ...defaultCatalogFilters(), sort: 'discount' }
    // 5折 → 8折 → 9折 → 無定價最後
    expect(applyCatalogFilters(src, f).map((p) => p.sku)).toEqual(['deep', 'mid8', 'shallow', 'none'])
  })
  it('#105 discountDepthOf：savings=(base−price)/base；無折扣/算不出＝0', () => {
    expect(discountDepthOf(C({ price: 300, basePrice: 400 }))).toBeCloseTo(0.25)
    expect(discountDepthOf(C({ price: 800, basePrice: 800 }))).toBe(0) // 原價＝無折扣
    expect(discountDepthOf(C({ price: 900, basePrice: 800 }))).toBe(0) // 高於原價＝無折扣
    expect(discountDepthOf(C({ price: null, basePrice: null }))).toBe(0)
    expect(discountDepthOf(null)).toBe(0)
    // 字串形態也吃（決策預期欄位可能是 string）
    expect(discountDepthOf(C({ price: '300', basePrice: '400' }))).toBeCloseTo(0.25)
  })
  it('#105 排序 depth：折扣深度降序；同值價格升序 tie-break；無折扣排後', () => {
    const src = [
      C({ sku: 'deep', price: 200, basePrice: 1000 }), // 0.80
      C({ sku: 'tie2', price: 500, basePrice: 1000 }), // 0.50，tie 組價格高者
      C({ sku: 'tie1', price: 400, basePrice: 800 }), // 0.50，tie 組價格低者
      C({ sku: 'shallow', price: 900, basePrice: 1000 }), // 0.10
      C({ sku: 'full', price: 100, basePrice: 100 }), // 0（無折扣）
      C({ sku: 'none', price: null, basePrice: null }), // 0（算不出）
    ]
    const f = { ...defaultCatalogFilters(), sort: 'depth' }
    expect(applyCatalogFilters(src, f).map((p) => p.sku)).toEqual([
      'deep',
      'tie1',
      'tie2',
      'shallow',
      'full',
      'none',
    ])
  })
  it('#105 defaultCatalogFilters 的 sort 即 depth', () => {
    expect(defaultCatalogFilters().sort).toBe('depth')
  })
})

describe('countActiveCatalogFilters', () => {
  it('預設/null → 0；sort 不計', () => {
    expect(countActiveCatalogFilters(defaultCatalogFilters())).toBe(0)
    expect(countActiveCatalogFilters(null)).toBe(0)
    expect(countActiveCatalogFilters({ ...defaultCatalogFilters(), sort: 'priceAsc' })).toBe(0)
  })
  it('價格區間＋三 toggle 各計 1', () => {
    expect(countActiveCatalogFilters({ ...defaultCatalogFilters(), priceBands: ['lt500'] })).toBe(1)
    expect(
      countActiveCatalogFilters({
        ...defaultCatalogFilters(),
        onlySale: true,
        onlyInStock: true,
        hideNoPrice: true,
      }),
    ).toBe(3)
  })
})