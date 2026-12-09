import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import WatchMobile from '../../src/components/mobile/WatchMobile.vue'
import {
  enrichWatchItem,
  enrichWatchList,
  hitProgress,
  targetText,
  isHit,
} from '../../src/lib/watch.js'

// A 3-point series (high → low → a rebound), current = the last point.
const RECORD = {
  sku: 1,
  series: [
    { date: '01-01', price: 4500 },
    { date: '06-01', price: 3200 },
    { date: '11-01', price: 3990 },
  ],
  current: 3990,
  low: 3200,
  high: 4500,
}

describe('lib/watch.js — enrichment', () => {
  it('maps a raw item to a flat card model (verdict, spark path, target text)', () => {
    const item = enrichWatchItem({ sku: 1, name: 'JBL Charge 5', threshold: { target: 3000 } }, RECORD, null)
    expect(item.sku).toBe(1)
    expect(item.name).toBe('JBL Charge 5')
    expect(item.current).toBe(3990)
    expect(item.target).toBe(3000)
    expect(item.targetText).toBe('目標 $3,000')
    expect(item.points).toBe(3)
    expect(item.low).toBe(3200)
    expect(item.high).toBe(4500)
    expect(typeof item.spark).toBe('string')
    expect(item.spark.startsWith('M')).toBe(true) // a real sparkline path
    expect(item.verdict.text).toBeTruthy()
    expect(item.verdict.level).toBeTruthy()
  })

  it('reports 到價 (hit) + a full progress when current <= target', () => {
    const item = enrichWatchItem({ sku: 1, threshold: { target: 4000 } }, RECORD, null)
    expect(item.hit).toBe(true)
    expect(item.progress).toBe(100)
    expect(isHit(3990, 4000)).toBe(true)
  })

  it('is null-safe with no record (N/A current, empty spark, 無歷史資料 verdict)', () => {
    const item = enrichWatchItem({ sku: 999, name: 'X', threshold: { target: 100 } }, null, null)
    expect(item.current).toBeNull()
    expect(item.spark).toBe('') // sparkPath([]) → ''
    expect(item.points).toBe(0)
    expect(item.verdict.text).toBe('無歷史資料')
    expect(item.verdict.level).toBe('muted')
  })

  it('falls back to the catalog price when the record has no current', () => {
    const item = enrichWatchItem({ sku: 2, threshold: {} }, { sku: 2, series: [] }, { sku: 2, price: 1200 })
    expect(item.current).toBe(1200)
  })

  it('targetText: a target groups via TWD SSOT; no target → 未設目標 (gate 19)', () => {
    expect(targetText(3000)).toBe('目標 $3,000')
    expect(targetText(null)).toBe('未設目標')
  })

  it('hitProgress is null-safe + clamps into 0..100', () => {
    expect(hitProgress(null, 100, 1, 10)).toBe(0) // null current
    expect(hitProgress(50, null, 1, 10)).toBe(0) // null target
    expect(hitProgress(50, 100, 1, 10)).toBe(100) // hit (current <= target)
    expect(hitProgress(80, 50, 1, 100)).toBe(40) // partial: 1 - (80-50)/(100-50)
  })

  it('enrichWatchList maps a whole raw list + is null-safe on junk rows', () => {
    const out = enrichWatchList([
      { sku: 1, name: 'A', threshold: { target: 3000 } },
      null,
      {},
    ], (sku) => (sku === 1 ? RECORD : null), null)
    expect(out).toHaveLength(3)
    expect(out[0].current).toBe(3990)
    expect(out[1].name).toBe('N/A') // null row degrades, never throws
    expect(out[2].points).toBe(0) // empty row degrades
  })
})

describe('WatchMobile.vue — the 追蹤 tab', () => {
  it('renders the empty state when the list is empty (point 5)', () => {
    const wrapper = mount(WatchMobile, { props: { list: [] } })
    expect(wrapper.text()).toContain('尚未追蹤任何商品')
    expect(wrapper.find('.w-cards').exists()).toBe(false)
    expect(wrapper.find('.w-empty').exists()).toBe(true)
  })

  it('renders one card per item with the name + verdict + the 查看/調整目標 buttons', () => {
    const list = [{ sku: 1, name: 'JBL Charge 5', threshold: { target: 3000 } }]
    const wrapper = mount(WatchMobile, { props: { list } })
    expect(wrapper.findAll('.w-cards-item')).toHaveLength(1)
    expect(wrapper.text()).toContain('JBL Charge 5')
    expect(wrapper.text()).toContain('查看')
    expect(wrapper.text()).toContain('調整目標')
    expect(wrapper.text()).toContain('現價')
  })

  it('the 展開走勢 toggle is collapsed by default, then expands the sparkline (point 4)', async () => {
    // sku 111557 is a real costco-history record (7-point series) so the
    // expanded panel draws a real .w-spark line.
    const list = [{ sku: 111557, name: 'X', threshold: { target: 3000 } }]
    const wrapper = mount(WatchMobile, { props: { list } })
    expect(wrapper.find('.w-trend-panel').exists()).toBe(false) // collapsed
    await wrapper.find('.w-trend-toggle').trigger('click')
    expect(wrapper.find('.w-trend-panel').exists()).toBe(true) // expanded
    expect(wrapper.find('.w-spark').exists()).toBe(true)
  })

  it('調整目標 opens a bottom sheet with the 3 快捷 presets (point 3)', async () => {
    const list = [{ sku: 1, name: 'X', threshold: { target: 3000 } }]
    const wrapper = mount(WatchMobile, { props: { list } })
    expect(wrapper.find('.w-sheet').exists()).toBe(false)
    await wrapper.find('.w-btn--adjust').trigger('click')
    expect(wrapper.find('.w-sheet').exists()).toBe(true)
    expect(wrapper.find('.w-sheet').text()).toContain('調整目標價')
    expect(wrapper.findAll('.w-preset')).toHaveLength(3)
  })

  it('heart click opens the 取消追蹤 confirm dialog (does NOT untrack at once)', async () => {
    const list = [{ sku: 1, name: 'JBL Charge 5', threshold: { target: 3000 } }]
    const wrapper = mount(WatchMobile, { props: { list } })
    await wrapper.find('.w-heart').trigger('click')
    // confirm dialog opens (role=dialog aria-modal, #83 修正 2)
    const dialog = wrapper.find('.w-confirm')
    expect(dialog.exists()).toBe(true)
    expect(dialog.attributes('role')).toBe('dialog')
    expect(dialog.attributes('aria-modal')).toBe('true')
    expect(dialog.text()).toContain('取消追蹤 JBL Charge 5')
    // the item is STILL tracked while the dialog is open
    expect(wrapper.findAll('.w-cards-item')).toHaveLength(1)
    expect(wrapper.find('.w-snackbar').exists()).toBe(false)
  })

  it('確認 untracks the item + shows the 恢復 snackbar', async () => {
    const list = [{ sku: 1, name: 'JBL Charge 5', threshold: { target: 3000 } }]
    const wrapper = mount(WatchMobile, { props: { list } })
    await wrapper.find('.w-heart').trigger('click')
    await wrapper.find('.w-confirm-btn--danger').trigger('click')
    expect(wrapper.find('.w-confirm').exists()).toBe(false) // dialog closed
    expect(wrapper.findAll('.w-cards-item')).toHaveLength(0) // removed
    expect(wrapper.find('.w-snackbar').exists()).toBe(true) // 恢復 snackbar
    expect(wrapper.find('.w-snackbar').text()).toContain('JBL Charge 5')
    expect(wrapper.find('.w-snackbar').text()).toContain('恢復')
  })

  it('取消 closes the dialog and keeps the item tracked', async () => {
    const list = [{ sku: 1, name: 'X', threshold: { target: 3000 } }]
    const wrapper = mount(WatchMobile, { props: { list } })
    await wrapper.find('.w-heart').trigger('click')
    await wrapper.find('.w-confirm-btn').trigger('click') // 取消
    expect(wrapper.find('.w-confirm').exists()).toBe(false) // dialog closed
    expect(wrapper.findAll('.w-cards-item')).toHaveLength(1) // still tracked
    expect(wrapper.find('.w-snackbar').exists()).toBe(false) // no snackbar
  })

  it('Escape closes the confirm dialog without untracking', async () => {
    const list = [{ sku: 1, name: 'X', threshold: { target: 3000 } }]
    const wrapper = mount(WatchMobile, { props: { list } })
    await wrapper.find('.w-heart').trigger('click')
    await wrapper.find('.w-confirm').trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('.w-confirm').exists()).toBe(false)
    expect(wrapper.findAll('.w-cards-item')).toHaveLength(1) // still tracked
  })

  it('the 恢復 snackbar re-adds the item and can be dismissed', async () => {
    const list = [{ sku: 1, name: 'X', threshold: { target: 3000 } }]
    const wrapper = mount(WatchMobile, { props: { list } })
    await wrapper.find('.w-heart').trigger('click')
    await wrapper.find('.w-confirm-btn--danger').trigger('click')
    expect(wrapper.find('.w-snackbar').exists()).toBe(true)
    await wrapper.find('.w-snackbar-restore').trigger('click')
    expect(wrapper.find('.w-snackbar').exists()).toBe(false) // dismissed
    expect(wrapper.findAll('.w-cards-item')).toHaveLength(1) // re-added via restore
  })

  it('the × close button dismisses the snackbar but leaves the item removed (#83 D4)', async () => {
    const list = [{ sku: 1, name: 'X', threshold: { target: 3000 } }]
    const wrapper = mount(WatchMobile, { props: { list } })
    await wrapper.find('.w-heart').trigger('click')
    await wrapper.find('.w-confirm-btn--danger').trigger('click')
    // the snackbar carries a × close button at the far right (after 恢復)
    const close = wrapper.find('.w-snackbar-close')
    expect(close.exists()).toBe(true)
    expect(close.attributes('aria-label')).toBe('關閉')
    expect(close.find('.m-ico--close').exists()).toBe(true) // the close glyph
    await close.trigger('click')
    expect(wrapper.find('.w-snackbar').exists()).toBe(false) // snackbar dismissed
    expect(wrapper.findAll('.w-cards-item')).toHaveLength(0) // item stays removed
    wrapper.unmount()
    // 恢復 still re-adds afterwards: a fresh mount re-seeds the store (the item
    // is intact there), and the same untrack → 確認 → 恢復 flow works again.
    const next = mount(WatchMobile, { props: { list: [{ sku: 1, name: 'X', threshold: { target: 3000 } }] } })
    await next.find('.w-heart').trigger('click')
    await next.find('.w-confirm-btn--danger').trigger('click')
    expect(next.find('.w-snackbar-restore').exists()).toBe(true)
    await next.find('.w-snackbar-restore').trigger('click')
    expect(next.findAll('.w-cards-item')).toHaveLength(1) // re-added via 恢復
  })
})
