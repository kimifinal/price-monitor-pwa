import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import MvmMobileProductCard from '../../src/components/mobile/MvmMobileProductCard.vue'
import CatalogProductCard from '../../src/components/mobile/CatalogProductCard.vue'
import NewArrivalCard from '../../src/components/mobile/NewArrivalCard.vue'
import ProductDetail from '../../src/components/mobile/ProductDetail.vue'
import MeMobile from '../../src/components/mobile/MeMobile.vue'
import MobileApp from '../../src/components/mobile/MobileApp.vue'
import {
  isWatched,
  count,
  list,
  seed,
  toggleWatch,
  removeWatch,
} from '../../src/lib/watchlist-store.js'

// #97 資料無關化：下方 mount(MobileApp) 的測試預設 active 為 MVM（特價）view，
// 卡片渲染自 baked src/data/mvm.json；目前 active 檔期 products 為空（#97 資料
// 缺口，使用者已知並延後），「卡上愛心點一下更新 badge」便無卡可點而紅——這是
// 資料缺口、不是 UI 回歸。此處 mock baked 資料模組提供確定性 fixture（遠未來
// 檔期＋1 筆 product，永不過期、與執行日期無關），斷言維持原樣不改強度。
vi.mock('../../src/data/mvm.json', () => ({
  default: {
    source_date: '2026-12-19',
    price_types: {
      online_only: { label: '線上', badge: '線上', meaning: '線上專屬價' },
      store_online_diff: { label: '賣場/線上', badge: '差', meaning: '賣場與線上價不同' },
      store_only: { label: '賣場', badge: '賣場', meaning: '賣場限定' },
    },
    tabs: [
      {
        tab_id: 'fixture-far-future',
        label: '測試檔期（#97 fixture）',
        // 遠未來區間（斜線格式＝解析器預期的 YYYY/MM/DD）：activePeriods
        // 永不剔除，測試與「今天」無關
        period: '2099/01/01 ~ 01/31',
        n_products: 1,
        description: '',
        price_type: 'online_only',
        products: [
          {
            sku: '990001',
            name: '測試特價商品',
            cat: '測試',
            type: 'online_only',
            orig: 1000,
            promo: 900,
            discount: 100,
          },
        ],
      },
    ],
  },
}))

// #82 — the reactive watchlist wiring: every product card, ProductDetail, the
// 我的 stats and the 追蹤 nav badge all read/write the ONE store
// (lib/watchlist-store.js), so a heart tap on any screen updates every other
// screen immediately (SSOT). These tests pin that wiring end to end:
//   • card heart → isWatched(sku) flips, count moves (+1 / −1)
//   • ProductDetail tracked follows the store
//   • MeMobile stats.total reacts to store mutations without a remount
//   • MobileApp 追蹤 badge appears only while count > 0
//   • D5: a card/detail watch carries { sku, name } only — no threshold, the
//     target stays empty.

// Isolated, deterministic store state per test (the store is a module
// singleton; seed() is the sanctioned test seam).
beforeEach(() => {
  globalThis.localStorage.clear()
  seed([])
})

// ── card fixtures (minimal, honest shapes — the cards are null-safe) ───────
const MVM_PRODUCT = {
  sku: 149699, // a NUMBER sku on purpose: the store compares sku as strings
  name: '測試特價商品',
  cat: '賣場',
  type: '',
  orig: 1269,
  promo: 1069,
  discount: 200,
}
const CATALOG_PRODUCT = {
  sku: 's-82',
  name: '測試全部頁商品',
  price: 100,
  basePrice: 120,
  discount: 20,
  online_only: false,
  stock: 'inStock',
}
const NEW_ITEM = {
  sku: 777001,
  name: '測試新品',
  tag: '電子',
  current: 500,
  low: 450,
  high: 600,
  first_seen: '2026-11-20',
}
const DETAIL_PRODUCT = {
  sku: '161367',
  name: '測試詳情商品',
  price: 2079,
  basePrice: 2399,
  discount: 320,
}

describe('#82 — 卡片愛心寫進 reactive store (SSOT)', () => {
  it('MvmMobileProductCard: heart ON → isWatched true + count 1; heart OFF → false + 0', async () => {
    const w = mount(MvmMobileProductCard, { props: { product: MVM_PRODUCT } })
    const heart = w.find('.m-heart')
    expect(heart.exists()).toBe(true)
    expect(isWatched('149699')).toBe(false)
    expect(count.value).toBe(0)

    await heart.trigger('click')
    // sku compares as a string: the card passed the number 149699
    expect(isWatched('149699')).toBe(true)
    expect(count.value).toBe(1)
    expect(heart.classes()).toContain('is-wished')

    await heart.trigger('click')
    expect(isWatched('149699')).toBe(false)
    expect(count.value).toBe(0)
    expect(heart.classes()).not.toContain('is-wished')
  })

  it('MvmMobileProductCard (D5): the watched entry carries { sku, name } — no target', () => {
    mount(MvmMobileProductCard, { props: { product: MVM_PRODUCT } })
      .find('.m-heart')
      .trigger('click')
    const entry = list().find((e) => String(e.sku) === '149699')
    expect(entry).toBeTruthy()
    expect(entry.name).toBe('測試特價商品')
    expect(entry.threshold?.target ?? null).toBeNull() // 目標預設為空
  })

  it('CatalogProductCard: heart ON → isWatched true + count 1; OFF → false + 0', async () => {
    const w = mount(CatalogProductCard, { props: { product: CATALOG_PRODUCT } })
    const heart = w.find('.m-heart')
    expect(isWatched('s-82')).toBe(false)

    await heart.trigger('click')
    expect(isWatched('s-82')).toBe(true)
    expect(count.value).toBe(1)
    expect(heart.classes()).toContain('is-wished')

    await heart.trigger('click')
    expect(isWatched('s-82')).toBe(false)
    expect(count.value).toBe(0)
  })

  it('NewArrivalCard: heart ON → isWatched true + count 1, and still emits watch', async () => {
    const w = mount(NewArrivalCard, { props: { item: NEW_ITEM } })
    const heart = w.find('.na-heart')
    expect(heart.exists()).toBe(true)
    expect(isWatched(777001)).toBe(false)

    await heart.trigger('click')
    expect(isWatched('777001')).toBe(true)
    expect(count.value).toBe(1)
    expect(heart.classes()).toContain('is-on')
    // the legacy 'watch' emit stays for parents that still listen
    expect(w.emitted('watch')).toBeTruthy()

    await heart.trigger('click')
    expect(isWatched('777001')).toBe(false)
    expect(count.value).toBe(0)
  })

  it('cross-card: a watch on one card is seen by the others (same store)', async () => {
    const mvm = mount(MvmMobileProductCard, { props: { product: MVM_PRODUCT } })
    await mvm.find('.m-heart').trigger('click')
    // a different card for the same sku reads the SAME store state
    const catalog = mount(CatalogProductCard, {
      props: { product: { ...CATALOG_PRODUCT, sku: 149699 } },
    })
    expect(catalog.find('.m-heart').classes()).toContain('is-wished')
    expect(count.value).toBe(1)
  })
})

describe('#82 — ProductDetail tracked 隨 store', () => {
  it('data-track flips isWatched + count, and the button reflects it', async () => {
    const w = mount(ProductDetail, { props: { product: DETAIL_PRODUCT } })
    const btn = w.find('[data-track]')
    expect(btn.exists()).toBe(true)
    expect(isWatched('161367')).toBe(false)

    await btn.trigger('click')
    expect(isWatched('161367')).toBe(true)
    expect(count.value).toBe(1)
    expect(btn.attributes('aria-pressed')).toBe('true')
    expect(w.emitted('toggle-track')?.at(-1)).toEqual([true])

    await btn.trigger('click')
    expect(isWatched('161367')).toBe(false)
    expect(count.value).toBe(0)
    expect(w.emitted('toggle-track')?.at(-1)).toEqual([false])
  })

  it('a card watch made BEFORE the detail opens is reflected immediately', async () => {
    seed([{ sku: '161367', name: '測試詳情商品' }])
    const w = mount(ProductDetail, { props: { product: DETAIL_PRODUCT } })
    expect(w.find('[data-track]').attributes('aria-pressed')).toBe('true')
  })
})

describe('#82 — MeMobile stats.total reacts to the store (no remount)', () => {
  it('stats.total follows store mutations while mounted', async () => {
    seed([
      { sku: '149699', name: 'A' },
      { sku: '153876', name: 'B' },
    ])
    const w = mount(MeMobile) // no props.list → the store is the source
    expect(w.find('[data-stat="total"]').text()).toBe('2')

    // a watch somewhere else (e.g. a card) must show up here live
    toggleWatch({ sku: '999888', name: 'C' })
    await nextTick()
    expect(w.find('[data-stat="total"]').text()).toBe('3')

    // and an unwatch brings it back down
    removeWatch('999888')
    await nextTick()
    expect(w.find('[data-stat="total"]').text()).toBe('2')
  })

  it('an injected props.list still seeds the store (test seam intact)', () => {
    const w = mount(MeMobile, {
      props: { list: [{ sku: '1', name: 'X' }, { sku: '2', name: 'Y' }] },
    })
    expect(w.find('[data-stat="total"]').text()).toBe('2')
    expect(count.value).toBe(2)
  })
})

describe('#82 — 導航『追蹤』badge 隨 count', () => {
  it('badge hidden at count 0, appears with the count, disappears at 0', async () => {
    const w = mount(MobileApp)
    const badge = () => w.find('.m-tab-badge')
    expect(badge().exists()).toBe(false)

    seed([{ sku: '149699', name: 'A' }, { sku: '153876', name: 'B' }])
    await nextTick()
    expect(badge().exists()).toBe(true)
    expect(badge().text()).toBe('2')

    removeWatch('153876')
    await nextTick()
    expect(badge().text()).toBe('1')

    seed([])
    await nextTick()
    expect(badge().exists()).toBe(false)
  })

  it('a heart tap on a rendered card updates the badge live', async () => {
    const w = mount(MobileApp)
    // 特價 is the default tab: its MVM card grid carries real hearts
    const heart = w.findAll('.m-heart').at(0)
    expect(heart.exists()).toBe(true)
    expect(w.find('.m-tab-badge').exists()).toBe(false)

    await heart.trigger('click')
    await nextTick()
    expect(w.find('.m-tab-badge').exists()).toBe(true)
    expect(w.find('.m-tab-badge').text()).toBe('1')
  })
})