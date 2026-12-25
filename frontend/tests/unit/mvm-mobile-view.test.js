import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import MvmMobileCatalog from '../../src/components/mobile/MvmMobileCatalog.vue'
import MvmMobileProductCard from '../../src/components/mobile/MvmMobileProductCard.vue'
import { loadMvmCatalog, sectionHeader, isPeriodExpired, activePeriods, defaultActiveTabForToday } from '../../src/lib/mvm.js'

// #49 (案 B) — the warm MVM 檔期 view (the "特價" tab) + its product card.
//
// Asserts the behaviours the 檔期 mockup + spec demand: 6 檔 chips on a
// horizontal axis, NO 賣場/線上 toggle, the section title in the exact spec form
// `N 筆 · 檔期名 · 到 MM/DD · 剩 K 天`, a full item list of the active 檔期, the
// "約 X 折" badge, and the 賣場 $X · 線上 $Y / 賣場 $X · 賣場 $Y last line.

const c = loadMvmCatalog()
const REF = new Date(2026, 10, 20) // pin "today" to 11/20 for determinism
const mountAt = (props = {}) =>
  mount(MvmMobileCatalog, {
    props: {
      tabs: c.tabs,
      priceTypes: c.priceTypes,
      sourceDate: c.sourceDate,
      refDate: REF,
      ...props,
    },
  })

describe('MvmMobileCatalog.vue — 6 檔 chips + section title + full list, no buy/online toggle', () => {
  it('renders one chip per OPEN 檔期 on the horizontal axis', () => {
    const w = mountAt()
    // #131: the chip set follows activePeriods at the pinned REF — 已過期 dropped,
    // #131 removed ghosts dropped — derived from the bake (count + order equality)
    // so the test is green before AND after the removed marks land.
    const expected = activePeriods(c.tabs, REF)
    const chips = w.findAll('.mvm-chip')
    expect(chips).toHaveLength(expected.length)
    expect(chips.map((n) => n.attributes('data-tab-id'))).toEqual(expected.map((t) => t.tab_id))
  })

  it('opens the first 檔期 with products and renders its FULL item list', () => {
    const w = mountAt()
    const w1 = c.tabs[1] // 66 products (tab[1] = 優惠期間 w1 after 黑色購物週 was inserted at [2])
    expect(w.findAll('.mvm-list')[0].attributes('data-active-tab')).toBe('fy27p3-mvm2-w1')
    expect(w.findAll('.m-card')).toHaveLength(w1.products.length)
  })

  it('renders the section title in the spec form N筆 · 檔期名 · MM/DD ~ MM/DD · 剩 K 天', () => {
    const w = mountAt()
    const h = sectionHeader(c.tabs[1], REF)
    const title = w.findAll('[data-mvm-section-title]')[0].text()
    expect(title).toContain(h.count)
    expect(title).toContain('10/26 ~ 11/22') // Kimi 11-22: full range, no "到 " prefix
    expect(title).toContain('剩 2 天')
    expect(title).toBe(h.text) // the whole string, in the spec order
  })

  it('has a round white 篩選 button and NO 賣場/線上 toggle (this is the 檔期 view)', () => {
    const w = mountAt()
    expect(w.find('[data-mvm-filter]').exists()).toBe(true)
    // the segmented 賣場/線上 control from the HOME mockup must NOT be here
    expect(w.find('[data-buyonline-toggle]').exists()).toBe(false)
    expect(w.find('.mvm-seg').exists()).toBe(false)
  })

  it('the 篩選 button flips aria-pressed on click', async () => {
    const w = mountAt()
    const f = w.find('[data-mvm-filter]')
    expect(f.attributes('aria-pressed')).toBe('false')
    await f.trigger('click')
    expect(f.attributes('aria-pressed')).toBe('true')
  })

  it('clicking a chip swaps the active 檔期 grid to its full list', async () => {
    const w = mountAt()
    // Click 線上專屬 chip via its tab-id (index shifted after 黑色購物週 was inserted at [2])
    const cyberChip = w.find('[data-tab-id="fy27p4-mvm2-cyber"]')
    expect(cyberChip.exists()).toBe(true)
    await cyberChip.trigger('click')
    expect(w.findAll('.mvm-list')[0].attributes('data-active-tab')).toBe('fy27p4-mvm2-cyber')
    expect(w.findAll('.m-card')).toHaveLength(c.tabs[3].products.length) // index 3 after insert
  })

  it('an empty 檔期 shows the empty-state, not a blank list', () => {
    // #131: the real bake's no-date empty 檔期 (黑色購物週/網購星期一) are now
    // removed ghosts that render no chip — verify the empty-state contract with
    // a synthetic OPEN-but-empty 檔期, independent of bake contents.
    const emptyOpen = { tab_id: 'synth-empty-open', label: '空檔期', period: '2026/11/10 ~ 12/31', products: [] }
    const w = mountAt({ tabs: [emptyOpen], initialTab: 'synth-empty-open' })
    expect(w.find('.mvm-empty').exists()).toBe(true)
    expect(w.find('.mvm-empty').text()).toBe('本檔期尚無可顯示品項')
    expect(w.findAll('.m-card')).toHaveLength(0)
  })

  it('passes the 檔期 range "MM/DD ~ MM/DD" through to each card as a date chip (no "到 " prefix)', () => {
    const w = mountAt()
    // the active 檔期 (w1) 10/26 ~ 11/22; every card shows "10/26 ~ 11/22" (Kimi 11-22 format)
    const dateChips = w.findAll('.m-badge-date')
    expect(dateChips.length).toBeGreaterThan(0)
    expect(dateChips[0].text()).toBe('10/26 ~ 11/22')
    expect(w.text()).toContain('10/26 ~ 11/22')
  })
})

describe('MvmMobileCatalog.vue — 已過期 檔期 移除 + chip slider (#49 Kimi corrections)', () => {
  it('renders ONLY the OPEN 檔期 chips — 已過期 and #131 removed are absent from the DOM', () => {
    const REF2 = new Date(2026, 10, 21) // pin today to 11/21
    const w = mountAt({ refDate: REF2 })
    const expected = activePeriods(c.tabs, REF2)
    const chips = w.findAll('.mvm-chip')
    // #131: the chip set is derived from activePeriods at REF2 (已過期 + removed
    // dropped) instead of a hard-coded count — green before AND after marks land.
    expect(chips.map((n) => n.attributes('data-tab-id'))).toEqual(expected.map((t) => t.tab_id))
    // #49 anchor: the 到 11/20 檔期 is 已過期 at 11/21 → absent (holds whether
    // dropped for expiry or for a future removed mark — either way, no chip).
    expect(w.find('[data-tab-id="fy27p3-mvm2-weekday"]').exists()).toBe(false)
  })

  it('each dated 檔期 chip stacks the name over its range (two lines); no-date reads 敬請期待', () => {
    const w = mountAt() // REF 11/20 → w1 (到 11/22) is OPEN
    const w1 = w.find('[data-tab-id="fy27p3-mvm2-w1"]')
    expect(w1.exists()).toBe(true)
    expect(w1.find('.mvm-chip-label').exists()).toBe(true)
    expect(w1.find('.mvm-chip-end').exists()).toBe(true)
    expect(w1.find('.mvm-chip-label').text()).toBe('優惠期間')
    expect(w1.find('.mvm-chip-end').text()).toBe('10/26 ~ 11/22') // Kimi 11-22: range format
    // #131: the no-date 敬請期待 chip is verified with a synthetic 檔期 that is
    // NOT removed — the real bake's no-date 佔位 (黑色購物週/網購星期一) are now
    // removed ghosts that render no chip at all (covered in the #131 block below).
    const nodate = { tab_id: 'synth-nodate', label: '黑色購物週', period: '敬請期待', products: [] }
    const w2 = mountAt({ tabs: [nodate] })
    const chip = w2.find('[data-tab-id="synth-nodate"]')
    expect(chip.find('.mvm-chip-label').text()).toBe('黑色購物週')
    expect(chip.find('.mvm-chip-end').exists()).toBe(true)
    expect(chip.find('.mvm-chip-end').text()).toBe('敬請期待')
  })

  it('the default active skips an EXPIRED first 檔期 and opens the first OPEN one with products', () => {
    const tabs = [
      {
        tab_id: 'ex-first', label: '已結束', period: '2026/01/01 ~ 11/05',
        n_products: 5, products: [{ sku: 1 }, { sku: 2 }, { sku: 3 }, { sku: 4 }, { sku: 5 }],
      },
      {
        tab_id: 'open-next', label: '進行中', period: '2026/11/10 ~ 12/31',
        n_products: 3, products: [{ sku: 6 }, { sku: 7 }, { sku: 8 }],
      },
    ]
    const w = mount(MvmMobileCatalog, {
      props: { tabs, priceTypes: c.priceTypes, sourceDate: '', refDate: new Date(2026, 10, 21) },
    })
    expect(w.find('[data-tab-id="ex-first"]').exists()).toBe(false) // 到 11/05 -> 已過期, removed
    expect(w.find('[data-tab-id="open-next"]').exists()).toBe(true)
    expect(w.findAll('.mvm-list')[0].attributes('data-active-tab')).toBe('open-next')
    expect(w.findAll('.m-card')).toHaveLength(3)
  })

  it('when EVERY 檔期 is 已過期 the view shows a graceful empty state, not raw data', () => {
    const tabs = [
      { tab_id: 'a', label: 'A', period: '2026/01/01 ~ 11/05', n_products: 3, products: [{ sku: 1 }, { sku: 2 }, { sku: 3 }] },
      { tab_id: 'b', label: 'B', period: '2026/01/01 ~ 02/01', n_products: 2, products: [{ sku: 4 }, { sku: 5 }] },
    ]
    const w = mount(MvmMobileCatalog, {
      props: { tabs, priceTypes: c.priceTypes, sourceDate: '2026/11/16', refDate: new Date(2026, 10, 21) },
    })
    expect(w.find('.mvm-empty-all').exists()).toBe(true)
    // #131: gap-day graceful empty copy (Kimi 拍板) — replaces 「全部檔期已結束」;
    // 「本檔期尚無可顯示品項」means "a 檔期 is selected but has no items", wrong here.
    expect(w.find('.mvm-empty-all').text()).toBe('目前無進行中檔期・敬請期待')
    expect(w.find('[data-tab-id="a"]').exists()).toBe(false)
    expect(w.find('[data-tab-id="b"]').exists()).toBe(false)
    expect(w.find('[data-mvm-filter]').exists()).toBe(false) // no section when nothing is open
    expect(w.find('.mvm-chip').exists()).toBe(false)
  })
})

describe('isPeriodExpired / activePeriods (#49) — only expired dropped, null-safe', () => {
  const REF = new Date(2026, 10, 21) // pin today to 11/21

  it('a 檔期 whose 結束日 is strictly before today is expired', () => {
    expect(isPeriodExpired({ tab_id: 'a', period: '2026/11/01 ~ 11/20' }, REF)).toBe(true)
  })

  it('an 結束日 equal to today is NOT expired (still live that day)', () => {
    expect(isPeriodExpired({ tab_id: 'b', period: '2026/11/01 ~ 11/21' }, REF)).toBe(false)
  })

  it('future 結束日 (11/22, 12/06, 12/18) are kept', () => {
    expect(isPeriodExpired({ period: '2026/11/27 ~ 11/22' }, REF)).toBe(false) // 到 11/22
    expect(isPeriodExpired({ period: '2026/11/27 ~ 12/06' }, REF)).toBe(false) // 到 12/06
    expect(isPeriodExpired({ period: '2026/11/30 ~ 12/18' }, REF)).toBe(false) // 到 12/18
  })

  it('a no-date / 敬請期待 / blank 檔期 is NEVER expired', () => {
    expect(isPeriodExpired({ tab_id: 'c', label: '網購星期一', period: '敬請期待' }, REF)).toBe(false)
    expect(isPeriodExpired({ tab_id: 'd', period: '' }, REF)).toBe(false)
    expect(isPeriodExpired({ tab_id: 'e', period: 'TBA' }, REF)).toBe(false)
  })

  it('is null-safe with no refDate (live clock) and on a null / empty tab', () => {
    expect(typeof isPeriodExpired({ period: '2026/01/01 ~ 11/20' })).toBe('boolean')
    expect(isPeriodExpired(null, REF)).toBe(false)
    expect(isPeriodExpired({}, REF)).toBe(false)
  })

  it('activePeriods drops 已過期 and #131 removed 檔期 at 11/21, keeps the rest (incl. no-date)', () => {
    const out = activePeriods(c.tabs, REF)
    const ids = out.map((t) => t.tab_id)
    // #49 anchor: the 到 11/20 檔期 is 已過期 at 11/21 → dropped.
    expect(ids).not.toContain('fy27p3-mvm2-weekday')
    // soundness: nothing 已過期 or removed survives the filter.
    for (const t of out) {
      expect(isPeriodExpired(t, REF)).toBe(false)
      expect(t.removed).toBeFalsy()
    }
    // completeness: every 檔期 that is neither 已過期 nor removed is kept —
    // including no-date 敬請期待 佔位 (with or without a removed field). Derived
    // from the bake, so green before AND after the #131 removed marks land.
    for (const t of c.tabs) {
      if (!t.removed && !isPeriodExpired(t, REF)) {
        expect(ids).toContain(t.tab_id)
      }
    }
  })

  it('does NOT drop an empty-but-future 檔期 (Kimi only asked about expired)', () => {
    const out = activePeriods(c.tabs, REF)
    const w2 = out.find((t) => t.tab_id === 'fy27p4-mvm2-w2') // 到 12/20, 0 listed products
    expect(w2).toBeTruthy()
  })
})

// #131 — 官方撤頁的幽靈檔期 (bake 標 removed:true) + gap 日 graceful empty。
// 根因:no-date 佔位檔期在 isPeriodExpired 語意下「永不過期」,官網撤頁後
// (CMS 404) 仍留在 activePeriods 佔用 OPEN chip 並 fallback 成首屏。removed
// 標記是 bake 端確定性 404 的證據;前端只消費它,向後相容(無此欄位行為不變)。
describe('#131 — removed 幽靈檔期不佔 activePeriods / 首屏', () => {
  const GAP_REF = new Date(2026, 11, 25) // gap 日:weekday 到 12/18、w2 到 12/20 皆已過期
  const GHOST = { tab_id: 'ghost-bf', label: '黑色購物週', period: '敬請期待', removed: true, products: [] }
  const LIVE = { tab_id: 'live-1', label: '進行中', period: '2026-12-01 ~ 12/31', products: [{ sku: 1 }] }

  it('activePeriods drops a removed no-date 檔期 (the ghost that never expires)', () => {
    const out = activePeriods([GHOST, LIVE], GAP_REF)
    expect(out.map((t) => t.tab_id)).toEqual(['live-1'])
  })

  it('a tab WITHOUT the removed field is unaffected (向後相容)', () => {
    const legacyGhost = { tab_id: 'legacy', label: '網購星期一', period: '敬請期待', products: [] }
    const out = activePeriods([legacyGhost], GAP_REF)
    expect(out.map((t) => t.tab_id)).toEqual(['legacy']) // no-date → 永不過期,kept
  })

  it('defaultActiveTabForToday never falls back over a removed ghost', () => {
    // ghost listed FIRST (list[0]) — the #96 old-rule fallback must still pick
    // the real (expired) 檔期 with products, never the removed placeholder.
    const tabs = [GHOST, { tab_id: 'ended', period: '2026-11-30 ~ 12/18', products: [{ sku: 2 }] }]
    expect(defaultActiveTabForToday(tabs, '', GAP_REF)).toBe('ended')
    // every tab removed → the honest '' (empty pool), not a ghost
    expect(defaultActiveTabForToday([GHOST], '', GAP_REF)).toBe('')
  })

  it('a removed ghost among OPEN 檔期 renders no chip and never becomes active', () => {
    const w = mount(MvmMobileCatalog, {
      props: { tabs: [GHOST, LIVE], priceTypes: c.priceTypes, sourceDate: '', refDate: GAP_REF },
    })
    expect(w.find('[data-tab-id="ghost-bf"]').exists()).toBe(false) // no OPEN chip for it
    expect(w.findAll('.mvm-chip')).toHaveLength(1)
    expect(w.findAll('.mvm-list')[0].attributes('data-active-tab')).toBe('live-1')
    expect(w.findAll('.m-card')).toHaveLength(1)
  })

  it('gap day (all 檔期 expired + ghosts removed) → graceful empty, no 本檔期尚無可顯示品項', () => {
    const w = mount(MvmMobileCatalog, {
      props: {
        tabs: [
          { tab_id: 'wd', label: '平日', period: '2026-11-30 ~ 12/18', products: [{ sku: 3 }] },
          GHOST,
        ],
        priceTypes: c.priceTypes,
        sourceDate: '',
        refDate: GAP_REF,
      },
    })
    expect(w.find('.mvm-empty-all').exists()).toBe(true)
    expect(w.find('.mvm-empty-all').text()).toBe('目前無進行中檔期・敬請期待')
    expect(w.text()).not.toContain('本檔期尚無可顯示品項') // wrong semantics for a gap day
    expect(w.find('.mvm-chip').exists()).toBe(false)
  })
})

// #127 — a tiny synthetic 檔期 so the 同源計數 test is deterministic (no
// dependence on the baked mvm.json contents): 6 products, two of them <7折.
const SYNTH_TAB = {
  tab_id: 'synth-127',
  label: '測試檔期',
  period: '2026-10-26 ~ 11/22',
  products: [
    { name: 'a', sku: 1, orig: 1000, promo: 500, discount: 500, type: 'online_only', cat: '家清' },
    { name: 'b', sku: 2, orig: 1000, promo: 850, discount: 150, type: null, cat: '家清' },
    { name: 'c', sku: 3, orig: 300, promo: 270, discount: 30, type: 'store_only', cat: '食品' },
    { name: 'd', sku: 4, orig: null, promo: null, discount: null, type: null, cat: '食品' },
    { name: 'e', sku: 5, orig: 2000, promo: 1400, discount: 600, type: 'store_online_diff', cat: '3C' },
    { name: 'f', sku: 6, orig: 800, promo: 400, discount: 400, type: 'online_only', cat: '3C' },
  ],
}

describe('#127 — section title 計數與過濾後清單同源', () => {
  it('無篩選時 title＝檔期可渲染筆數', () => {
    const w = mountAt({ tabs: [SYNTH_TAB] })
    expect(w.findAll('.m-card')).toHaveLength(6)
    expect(w.find('[data-mvm-section-title]').text()).toContain('6 筆')
  })

  it('套 deal filter 後 title 筆數＝收縮後清單長度（同源）', async () => {
    const w = mountAt({ tabs: [SYNTH_TAB] })
    await w.find('[data-mvm-filter]').trigger('click')
    const chip = w.findAll('.fs-chip').find((c) => c.text().trim() === '<7折')
    expect(chip).toBeTruthy() // <7折 chip 存在（a/f 為 5 折）
    await chip.trigger('click')
    await w.find('.fs-apply').trigger('click')
    expect(w.findAll('.m-card')).toHaveLength(2) // 只剩 a + f
    expect(w.find('[data-mvm-section-title]').text()).toContain('2 筆')
  })
})

describe('MvmMobileProductCard.vue — 約X折 badge + 賣場/線上 last line (warm)', () => {
  const mountCard = (product, tabPriceType = '') =>
    mount(MvmMobileProductCard, {
      props: { product, tabPriceType, priceTypes: c.priceTypes, endDate: '11/22' },
    })

  it('renders 約 X 折 from zheOf and the 賣場 $X · 線上 $Y last line', () => {
    const w = mountCard({
      sku: 154795,
      name: '五月花 厚棒抽取式衛生紙 100抽X60入',
      cat: '家清',
      type: 'online_only',
      orig: 1149,
      promo: 919,
      discount: 230,
    })
    expect(w.text()).toContain('約 8 折') // zheOf(1149->919) = 8
    expect(w.text()).toContain('賣場 $1,149 · 線上 $919')
    expect(w.find('.m-card-promo').text()).toBe('$919')
    expect(w.find('.m-card-orig').text()).toBe('$1,149')
  })

  it('a store-only item reads 賣場 $X · 賣場 $Y', () => {
    const w = mountCard({ sku: 4, name: 'X', cat: '家電', orig: 449, promo: 359, type: 'store_only' }, 'store_only')
    expect(w.text()).toContain('賣場 $449 · 賣場 $359')
    expect(w.text()).not.toContain('線上')
  })

  it('a 1 折 and a 9 折 product show 約 1 折 / 約 9 折 (the 個位)', () => {
    expect(
      mountCard({ sku: 1, name: '金冠 速溶咖啡', orig: 1000, promo: 121, discount: 879, type: 'online_only' }).text(),
    ).toContain('約 1 折')
    expect(
      mountCard({ sku: 2, name: '王品 火鍋料', orig: 349, promo: 329, discount: 20, type: 'online_only' }).text(),
    ).toContain('約 9 折')
  })

  it('the heart toggle flips aria-pressed (視覺 only this pass)', async () => {
    const w = mountCard({ sku: 1, name: 'X', orig: 449, promo: 359, type: 'online_only' })
    const heart = w.find('.m-heart')
    expect(heart.attributes('aria-pressed')).toBe('false')
    await heart.trigger('click')
    expect(heart.attributes('aria-pressed')).toBe('true')
  })

  it('a missing figure reads N/A and never an em/en dash', () => {
    const w = mountCard({ sku: 3, name: '品項', orig: 1000, promo: null, type: 'online_only', discount: null })
    expect(w.text()).toContain('N/A')
    expect(w.text()).toContain('賣場 $1,000 · 線上 N/A')
    expect(w.text()).not.toContain('—')
    expect(w.text()).not.toContain('–')
  })
})
