import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { onlineRecordBySku } from '../../src/lib/mvm.js'
import { recordBySku } from '../../src/lib/history.js'
import { promoRecord } from '../../src/lib/detail.js'
import ProductDetail from '../../src/components/mobile/ProductDetail.vue'
import mvmData from '../../src/data/mvm.json'
import costcoHistoryData from '../../src/data/costco-history.json'

// #56 — 線上(online)歷史序列 接進商品詳情頁。
//
// 「線上」列 record＝兩個真實來源合併（使用者拍板，不可改）：
//   (1) 每日目錄價序列——costco-history observations（與 history.js recordBySku
//       同一份 baked snapshot）；
//   (2) MVM 檔期點——檔期開始 orig、檔期結束 promo。
// 合併規則：依日期排序、同日去重（同日保留 MVM 檔期點；同日多筆每日觀測保留
// 最新一筆）。兩個來源皆空 → null（誠實「待補」placeholder，絕不畫假曲線）。
// 「賣場」列（recordBySku）完全不動——兩列同源。

// The 3 skus that appear in BOTH costco-history.json and the MVM 檔期 catalog
// （合併序列的測試材料：檔期點＋每日觀測同日去重都看得到）。
const MVM_OVERLAP = ['144129', '153555', '1646074']

// A sku with ONLY daily costco-history observations (no MVM 檔期) → 真序列。
const HISTORY_ONLY = '111557'

// A sku that is ONLY in the MVM 檔期 catalog (no daily observations) → 檔期點序列。
const MVM_ONLY = '154795'

// A sku in NEITHER source → null（placeholder path）。
const NEITHER_SKU = '999999'

// Build the {orig, promo, period} for a sku from the MVM source snapshot (SSOT),
// so the test cross-checks the builder against the data it must come from — not
// hardcoded figures.
function mvmProductFor(sku) {
  const hit = mvmData.tabs.flatMap((t) =>
    Array.isArray(t.products)
      ? t.products.filter((p) => String(p.sku) === String(sku)).map((p) => ({ tab: t, product: p }))
      : [],
  )
  return hit[0] || null
}

// The raw costco-history item for a sku (SSOT for the daily observations).
function historyItemFor(sku) {
  const hit = costcoHistoryData.items.find((it) => String(it.sku) === String(sku))
  if (!hit) throw new Error(`sku ${sku} not found in costco-history.json`)
  return hit
}

describe('#56 onlineRecordBySku — 每日目錄價＋MVM 檔期點合併 (lib/mvm.js)', () => {
  it('(a) 有 history 無檔期 → 真序列（111557：序列＝每日觀測，無檔期點）', () => {
    const rec = onlineRecordBySku(HISTORY_ONLY)
    expect(rec, `sku ${HISTORY_ONLY} should have an online record`).not.toBeNull()
    expect(rec.hasSeries).toBe(true)
    expect(rec.source).toBe('online')
    // 與賣場列同源：序列就是 costco-history 的每日觀測（7 點），沒有檔期點。
    const item = historyItemFor(HISTORY_ONLY)
    expect(rec.series).toHaveLength(item.series.length)
    expect(rec.points).toBe(item.series.length)
    expect(rec.series.every((p) => p.kind == null)).toBe(true)
    // Metrics 由每日觀測算出（平穩 2499 → 省 0、歷史最低）。
    expect(rec.current).toBe(item.current)
    expect(rec.low).toBe(item.low)
    expect(rec.high).toBe(item.high)
    expect(rec.drop_pct_from_high).toBe(item.drop_pct_from_high)
    expect(rec.at_all_time_low).toBe(item.at_all_time_low)
  })

  it('(b) 有檔期點 → orig/promo 入序列、依日期排序（144129）', () => {
    const rec = onlineRecordBySku('144129')
    expect(rec).not.toBeNull()
    // MVM 檔期點：orig 在檔期開始、promo 在檔期結束（ISO dates）。
    const { product } = mvmProductFor('144129')
    const origPt = rec.series.find((p) => p.kind === 'orig')
    const promoPt = rec.series.find((p) => p.kind === 'promo')
    expect(origPt, 'orig 檔期點應入序列').toBeTruthy()
    expect(origPt.observed_at).toBe('2026-10-26')
    expect(origPt.price).toBe(Number(product.orig))
    expect(promoPt, 'promo 檔期點應入序列').toBeTruthy()
    expect(promoPt.observed_at).toBe('2026-11-22')
    expect(promoPt.price).toBe(Number(product.promo))
    // 每日觀測也入序列（2026-10-29 .. 2026-11-14）。
    expect(rec.series.some((p) => p.kind == null)).toBe(true)
    // 依日期遞增排序。
    const days = rec.series.map((p) => String(p.observed_at).slice(0, 10))
    expect(days).toEqual([...days].sort())
    // 無重複日期（同日去重）。
    expect(new Set(days).size).toBe(days.length)
    // Metrics 與合併序列一致。
    const prices = rec.series.map((p) => p.price)
    expect(rec.points).toBe(rec.series.length)
    expect(rec.high).toBe(Math.max(...prices))
    expect(rec.low).toBe(Math.min(...prices))
    expect(rec.current).toBe(prices[prices.length - 1])
  })

  it('(b) 同日去重——保留 MVM 檔期點（153555：檔期結束 11-22 與每日觀測同日）', () => {
    const rec = onlineRecordBySku('153555')
    const day22 = rec.series.filter((p) => String(p.observed_at).slice(0, 10) === '2026-11-22')
    expect(day22).toHaveLength(1)
    expect(day22[0].kind).toBe('promo') // 同日：保留 MVM 檔期點
    expect(day22[0].source).toBe('online')
    // 來源資料確實有當日的每日觀測（已被去重掉）——去重有實際發生。
    const item = historyItemFor('153555')
    expect(item.series.some((p) => String(p.observed_at).startsWith('2026-11-22'))).toBe(true)
  })

  it('(b) 同日去重——同日多筆每日觀測保留最新（144129：11-11 有兩筆）', () => {
    const rec = onlineRecordBySku('144129')
    const day11 = rec.series.filter((p) => String(p.observed_at).slice(0, 10) === '2026-11-11')
    expect(day11).toHaveLength(1)
    const item = historyItemFor('144129')
    const histDay11 = item.series.filter((p) => String(p.observed_at).startsWith('2026-11-11'))
    expect(histDay11).toHaveLength(2) // 來源資料有兩筆同日觀測
    expect(day11[0].observed_at).toBe(
      histDay11.map((p) => String(p.observed_at)).sort().at(-1),
    ) // 保留最新一筆
  })

  it('MVM-only sku（無每日觀測）→ 仍是檔期 orig/promo 兩點（154795）', () => {
    const rec = onlineRecordBySku(MVM_ONLY)
    expect(rec).not.toBeNull()
    expect(rec.series).toHaveLength(2)
    expect(rec.series[0].kind).toBe('orig')
    expect(rec.series[1].kind).toBe('promo')
    expect(rec.series[0].observed_at).toBe('2026-10-26')
    expect(rec.series[1].observed_at).toBe('2026-11-22')
    const { product } = mvmProductFor(MVM_ONLY)
    expect(rec.series[0].price).toBe(Number(product.orig))
    expect(rec.series[1].price).toBe(Number(product.promo))
  })

  it('(c) 兩來源皆無 → null（placeholder path）', () => {
    expect(onlineRecordBySku(NEITHER_SKU)).toBeNull()
    expect(onlineRecordBySku('does-not-exist')).toBeNull()
    expect(onlineRecordBySku(null)).toBeNull()
  })
})

describe('#56 賣場列 recordBySku 不動 (lib/history.js)', () => {
  it('賣場列 record 是 raw costco-history record——不受線上合併影響', () => {
    const rec = recordBySku('144129')
    expect(rec).not.toBeNull()
    // raw record：序列就是來源資料原樣（18 點，含 11-11 同日兩筆——不去重、不合併）。
    const item = historyItemFor('144129')
    expect(rec.series).toHaveLength(item.series.length)
    expect(rec.current).toBe(item.current)
    expect(rec.low).toBe(item.low)
    expect(rec.high).toBe(item.high)
    // 線上列是合併＋去重後的序列（19 點）——兩列同源、賣場列 untouched。
    expect(onlineRecordBySku('144129').series).toHaveLength(19)
    expect(recordBySku(NEITHER_SKU)).toBeNull()
  })
})

describe('#56 promoRecord online row (lib/detail.js)', () => {
  it('renders a curve when the online record has a series', () => {
    for (const sku of MVM_OVERLAP) {
      const online = onlineRecordBySku(sku)
      // A catalog/MVM item; the online row reads ONLY from the online record.
      const r = promoRecord({ sku, name: 'X' }, null, '', online)
      expect(r.online.hasSeries, `sku ${sku}`).toBe(true)
      expect(Array.isArray(r.online.series)).toBe(true)
      expect(r.online.series.length).toBeGreaterThan(1)
      // sparkPath produces an "M…L…" path with > 1 point.
      expect(r.online.spark).toMatch(/^M/)
      expect(r.online.spark.split('L').length).toBeGreaterThan(1)
      // verdict + metrics mirrored from 賣場.
      expect(r.online.verdict).toHaveProperty('key')
      expect(typeof r.online.drops).toBe('number')
      expect(r.online.drops).toBeGreaterThanOrEqual(1)
      expect(r.online.lowText).toMatch(/^\$/)
      expect(r.online.nowText).toMatch(/^\$/)
    }
  })

  it('keeps the "待補" placeholder when there is no online record', () => {
    const r = promoRecord({ sku: NEITHER_SKU, name: 'X' }, null, '', null)
    expect(r.online.hasSeries).toBe(false)
    expect(r.online.note).toMatch(/待補/)
    // No series / spark / verdict in the placeholder path.
    expect(r.online.series).toBeUndefined()
    expect(r.online.spark).toBeUndefined()
    expect(r.online.verdict).toBeUndefined()
  })

  it('defaults to the placeholder when no online record arg is passed', () => {
    // Mirrors the pre-#56 call shape (onlineRecord undefined) — must not crash.
    const r = promoRecord({ sku: '153289', name: 'X' })
    expect(r.online.hasSeries).toBe(false)
    expect(r.online.note).toMatch(/待補/)
  })
})

describe('#56 ProductDetail online row rendering', () => {
  it('renders the online sparkline for every MVM-overlap sku', async () => {
    // All three costco-overlap skus render a real curve through the UI — not just
    // one — so the 線上 row is proven for 144129 / 153555 / 1646074.
    for (const sku of MVM_OVERLAP) {
      const online = onlineRecordBySku(sku)
      const wrapper = mount(ProductDetail, {
        props: {
          product: { sku, name: '線上商品' },
          onlineRecord: online,
        },
      })
      // The online row renders a curve (spark path) — not just a placeholder note.
      expect(wrapper.find('[data-promo-online-spark]').exists(), `sku ${sku} spark`).toBe(true)
      expect(wrapper.find('[data-promo-online-spark] path').exists(), `sku ${sku} path`).toBe(true)
      expect(wrapper.find('[data-promo-online-drops]').exists(), `sku ${sku} drops`).toBe(true)
      // The placeholder note is gone when a real series renders.
      expect(wrapper.find('[data-promo-online-note]').exists(), `sku ${sku} note`).toBe(false)
      await wrapper.vm.$nextTick()
    }
  })

  it('renders the online sparkline for a history-only sku (111557)', async () => {
    // 有 history 無檔期：每日目錄價序列也要能畫出真曲線（不是 placeholder）。
    const online = onlineRecordBySku(HISTORY_ONLY)
    const wrapper = mount(ProductDetail, {
      props: {
        product: { sku: HISTORY_ONLY, name: '每日目錄價商品' },
        onlineRecord: online,
      },
    })
    expect(wrapper.find('[data-promo-online-spark]').exists()).toBe(true)
    expect(wrapper.find('[data-promo-online-spark] path').exists()).toBe(true)
    expect(wrapper.find('[data-promo-online-note]').exists()).toBe(false)
    await wrapper.vm.$nextTick()
  })

  it('keeps the placeholder note when no online record is passed', async () => {
    const wrapper = mount(ProductDetail, {
      props: {
        product: { sku: NEITHER_SKU, name: '非 MVM 商品' },
      },
    })
    expect(wrapper.find('[data-promo-online-note]').exists()).toBe(true)
    expect(wrapper.text()).toContain('待補')
    expect(wrapper.find('[data-promo-online-spark]').exists()).toBe(false)
    await wrapper.vm.$nextTick()
  })
})