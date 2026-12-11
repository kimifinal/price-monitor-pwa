// deal-filters.js 的 vitest 覆蓋（#84）：band/channel 純函數＋組合篩選＋邊界
// （null 價格、未標折扣、空清單）。
import { describe, it, expect } from 'vitest'
import {
  defaultDealFilters,
  dealBandOf,
  dealChannelOf,
  applyDealFilters,
  countActiveDealFilters,
} from '../../src/lib/deal-filters.js'

const P = (o = {}) => ({
  sku: 'x',
  name: 'n',
  cat: '食品',
  type: null,
  orig: null,
  promo: null,
  discount: 0,
  ...o,
})

describe('dealBandOf', () => {
  it('null/非物件 → none', () => {
    expect(dealBandOf(null)).toBe('none')
    expect(dealBandOf(undefined)).toBe('none')
  })
  it('orig/promo 任一為 null → none（未標折扣）', () => {
    expect(dealBandOf(P({ orig: 1000, promo: null }))).toBe('none')
    expect(dealBandOf(P({ orig: null, promo: 900 }))).toBe('none')
  })
  it('≥8折 → ge8（含 8 折邊界）', () => {
    expect(dealBandOf(P({ orig: 1000, promo: 900 }))).toBe('ge8')
    expect(dealBandOf(P({ orig: 1000, promo: 800 }))).toBe('ge8')
  })
  it('7-8折（含 7 折）→ 7to8', () => {
    expect(dealBandOf(P({ orig: 1000, promo: 740 }))).toBe('7to8')
    expect(dealBandOf(P({ orig: 1000, promo: 700 }))).toBe('7to8')
  })
  it('<7折 → lt7', () => {
    expect(dealBandOf(P({ orig: 1000, promo: 640 }))).toBe('lt7')
  })
})

describe('dealChannelOf', () => {
  it('online_only → online', () => {
    expect(dealChannelOf(P({ type: 'online_only' }))).toBe('online')
  })
  it('store_only* 變體一律 → store', () => {
    expect(dealChannelOf(P({ type: 'store_only' }))).toBe('store')
    expect(dealChannelOf(P({ type: 'store_only_weight' }))).toBe('store')
    expect(dealChannelOf(P({ type: 'store_only_special' }))).toBe('store')
  })
  it('store_online_diff → diff', () => {
    expect(dealChannelOf(P({ type: 'store_online_diff' }))).toBe('diff')
  })
  it('null/其他 → null', () => {
    expect(dealChannelOf(P({ type: null }))).toBeNull()
    expect(dealChannelOf(P({ type: 'weird' }))).toBeNull()
    expect(dealChannelOf(null)).toBeNull()
  })
})

describe('applyDealFilters', () => {
  const items = () => [
    P({ sku: 'a', cat: '食品', orig: 1000, promo: 500, discount: 500, type: 'online_only' }),
    P({ sku: 'b', cat: '家清', orig: 1000, promo: 900, discount: 100 }),
    P({ sku: 'c', cat: '食品', orig: null, promo: null, discount: null, type: 'store_only_weight' }),
    P({ sku: 'd', cat: '家電', orig: 800, promo: 400, discount: 400, type: 'store_online_diff' }),
  ]

  it('null/非陣列 → 空陣列', () => {
    expect(applyDealFilters(null, null)).toEqual([])
    expect(applyDealFilters(undefined, undefined)).toEqual([])
    expect(applyDealFilters('x', {})).toEqual([])
  })
  it('空清單 → 空陣列', () => {
    expect(applyDealFilters([], defaultDealFilters())).toEqual([])
  })
  it('預設條件 → 原清單（新陣列、不改輸入）', () => {
    const src = items()
    const out = applyDealFilters(src, defaultDealFilters())
    expect(out).not.toBe(src)
    expect(out.map((p) => p.sku)).toEqual(['a', 'b', 'c', 'd'])
    expect(src.map((p) => p.sku)).toEqual(['a', 'b', 'c', 'd']) // 輸入未動
  })
  it('類別多選', () => {
    const f = { ...defaultDealFilters(), cats: ['食品'] }
    expect(applyDealFilters(items(), f).map((p) => p.sku)).toEqual(['a', 'c'])
  })
  it('折扣帶多選（含 none 未標折扣）', () => {
    const f = { ...defaultDealFilters(), bands: ['ge8', 'none'] }
    expect(applyDealFilters(items(), f).map((p) => p.sku)).toEqual(['b', 'c'])
    const f2 = { ...defaultDealFilters(), bands: ['lt7'] }
    expect(applyDealFilters(items(), f2).map((p) => p.sku)).toEqual(['a', 'd'])
  })
  it('通路多選：無通路標記的品項被排除', () => {
    const f = { ...defaultDealFilters(), channels: ['online'] }
    expect(applyDealFilters(items(), f).map((p) => p.sku)).toEqual(['a'])
    const f2 = { ...defaultDealFilters(), channels: ['store', 'diff'] }
    expect(applyDealFilters(items(), f2).map((p) => p.sku)).toEqual(['c', 'd'])
  })
  it('排序：折扣深→淺（未標折扣排最後）', () => {
    const f = { ...defaultDealFilters(), sort: 'discount' }
    // a: 500/1000=0.5 最深；d: 400/800=0.5 同深（穩定排序 a 在前）；b: 0.9；c: 未標最後
    expect(applyDealFilters(items(), f).map((p) => p.sku)).toEqual(['a', 'd', 'b', 'c'])
  })
  it('排序：省最多（discount 降、null 排最後）', () => {
    const f = { ...defaultDealFilters(), sort: 'savings' }
    // a:500 > d:400 > b:100 > c:null
    expect(applyDealFilters(items(), f).map((p) => p.sku)).toEqual(['a', 'd', 'b', 'c'])
  })
  it('排序：days 維持原序（同檔期天數一致）', () => {
    const f = { ...defaultDealFilters(), sort: 'days' }
    expect(applyDealFilters(items(), f).map((p) => p.sku)).toEqual(['a', 'b', 'c', 'd'])
  })
  it('條件組合：類別＋通路＋排序', () => {
    const src = [
      P({ sku: 'x1', cat: '食品', type: 'online_only', orig: 1000, promo: 900, discount: 100 }),
      P({ sku: 'x2', cat: '食品', type: 'store_online_diff', orig: 1000, promo: 600, discount: 400 }),
      P({ sku: 'x3', cat: '家清', type: 'online_only', orig: 500, promo: 450, discount: 50 }),
    ]
    const f = { cats: ['食品'], bands: [], channels: ['online', 'diff'], sort: 'savings' }
    // x1/x2 是食品；x3 家清被類別排除；省最多排序 x2(400) > x1(100)
    expect(applyDealFilters(src, f).map((p) => p.sku)).toEqual(['x2', 'x1'])
  })
})

describe('countActiveDealFilters', () => {
  it('預設/null → 0', () => {
    expect(countActiveDealFilters(defaultDealFilters())).toBe(0)
    expect(countActiveDealFilters(null)).toBe(0)
  })
  it('sort 是排序不是條件，不計入', () => {
    expect(countActiveDealFilters({ ...defaultDealFilters(), sort: 'discount' })).toBe(0)
  })
  it('三組條件各計 1', () => {
    expect(countActiveDealFilters({ ...defaultDealFilters(), cats: ['食品'] })).toBe(1)
    expect(countActiveDealFilters({ ...defaultDealFilters(), bands: ['ge8'] })).toBe(1)
    expect(countActiveDealFilters({ ...defaultDealFilters(), channels: ['online'] })).toBe(1)
    expect(
      countActiveDealFilters({ cats: ['a'], bands: ['b'], channels: ['c'], sort: 'savings' }),
    ).toBe(3)
  })
})