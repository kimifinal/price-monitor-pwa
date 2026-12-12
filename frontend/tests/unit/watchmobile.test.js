import { describe, it, expect, vi, afterEach } from 'vitest'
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

// ── 新增追蹤 bottom sheet (#86; mockup watch-add-v1) ─────────────────────────
describe('WatchMobile.vue — 新增追蹤 bottom sheet (#86)', () => {
  // The ＋ flow mirrors to the items API through fetch; stub it per test and
  // restore afterwards (jsdom may not define fetch at all — the component
  // guards both cases).
  const savedFetch = globalThis.fetch
  afterEach(() => {
    if (savedFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = savedFetch
  })

  async function openAddSheet(wrapper) {
    await wrapper.find('.w-add').trigger('click')
    return wrapper.find('.w-sheet[aria-label="新增追蹤"]')
  }

  it('the ＋ button carries the plus glyph and opens the 新增追蹤 sheet', async () => {
    const wrapper = mount(WatchMobile, { props: { list: [] } })
    const add = wrapper.find('.w-add')
    expect(add.attributes('aria-label')).toBe('新增追蹤')
    expect(add.find('.m-ico--plus').exists()).toBe(true) // ＋ glyph, not box
    expect(add.find('.m-ico--box').exists()).toBe(false)
    const sheet = await openAddSheet(wrapper)
    expect(sheet.exists()).toBe(true)
    expect(sheet.attributes('role')).toBe('dialog')
    expect(sheet.attributes('aria-modal')).toBe('true')
    expect(sheet.text()).toContain('新增追蹤')
    expect(sheet.text()).toContain('手動加入品項，到價時通知你')
    // 品名 / 目標價 / 品項連結（選填）fields + the 3 快捷 chips + actions
    expect(sheet.findAll('input')).toHaveLength(3)
    expect(sheet.findAll('.w-preset').map((b) => b.text())).toEqual(['歷史最低', '現價 -10%', '現價'])
    expect(sheet.text()).toContain('品項連結（選填）')
    expect(sheet.text()).toContain('取消')
    expect(sheet.text()).toContain('加入追蹤')
    wrapper.unmount()
  })

  it('a blank submit is blocked inline — no fetch, no add, sheet stays open', async () => {
    globalThis.fetch = vi.fn()
    const wrapper = mount(WatchMobile, { props: { list: [] } })
    const sheet = await openAddSheet(wrapper)
    await sheet.find('.w-sheet-btn--primary').trigger('click')
    expect(wrapper.find('.w-sheet-error').exists()).toBe(true)
    expect(wrapper.find('.w-sheet-error').text()).toBe('請填入品名')
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(sheet.exists()).toBe(true) // still open
    expect(wrapper.findAll('.w-cards-item')).toHaveLength(0)
    wrapper.unmount()
  })

  it('a blank / non-positive 目標價 is blocked too (name filled)', async () => {
    globalThis.fetch = vi.fn()
    const wrapper = mount(WatchMobile, { props: { list: [] } })
    const sheet = await openAddSheet(wrapper)
    const inputs = sheet.findAll('input')
    await inputs[0].setValue('測試品項')
    await sheet.find('.w-sheet-btn--primary').trigger('click') // 目標價 blank
    expect(wrapper.find('.w-sheet-error').text()).toBe('目標價須為大於 0 的數字')
    await inputs[1].setValue('-5')
    await sheet.find('.w-sheet-btn--primary').trigger('click') // 目標價 <= 0
    expect(wrapper.find('.w-sheet-error').text()).toBe('目標價須為大於 0 的數字')
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(wrapper.findAll('.w-cards-item')).toHaveLength(0)
    wrapper.unmount()
  })

  it('a valid submit POSTs /api/items, updates the list, closes the sheet, clears fields', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true }))
    const wrapper = mount(WatchMobile, { props: { list: [] } })
    const sheet = await openAddSheet(wrapper)
    const inputs = sheet.findAll('input')
    await inputs[0].setValue('雀巢奇巧 F1 賽車巧克力禮盒組')
    await inputs[1].setValue('199')
    await inputs[2].setValue('https://www.costco.com.tw/x')
    await sheet.find('.w-sheet-btn--primary').trigger('click')
    // the items API got the same payload shape as the desktop form
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    const [url, init] = globalThis.fetch.mock.calls[0]
    expect(String(url)).toContain('api/items')
    expect(init.method).toBe('POST')
    const body = JSON.parse(init.body)
    expect(body.name).toBe('雀巢奇巧 F1 賽車巧克力禮盒組')
    expect(body.target).toBe(199)
    expect(body.url).toBe('https://www.costco.com.tw/x')
    expect(body.currency).toBe('TWD')
    // sheet closed + the list updated immediately (the store is the SSOT)
    expect(wrapper.find('.w-sheet[aria-label="新增追蹤"]').exists()).toBe(false)
    expect(wrapper.findAll('.w-cards-item')).toHaveLength(1)
    expect(wrapper.text()).toContain('雀巢奇巧 F1 賽車巧克力禮盒組')
    // reopening shows cleared fields
    const reopened = await openAddSheet(wrapper)
    expect(reopened.findAll('input').map((i) => i.element.value)).toEqual(['', '', ''])
    wrapper.unmount()
  })

  it('a failing POST never blocks the add (offline-first: the store is the commit)', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error('offline')
    })
    const wrapper = mount(WatchMobile, { props: { list: [] } })
    const sheet = await openAddSheet(wrapper)
    const inputs = sheet.findAll('input')
    await inputs[0].setValue('離線品項')
    await inputs[1].setValue('88')
    await sheet.find('.w-sheet-btn--primary').trigger('click')
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.w-sheet[aria-label="新增追蹤"]').exists()).toBe(false)
    expect(wrapper.findAll('.w-cards-item')).toHaveLength(1) // added anyway
    wrapper.unmount()
  })

  it('adds locally even when fetch is unavailable (static host)', async () => {
    delete globalThis.fetch
    const wrapper = mount(WatchMobile, { props: { list: [] } })
    const sheet = await openAddSheet(wrapper)
    const inputs = sheet.findAll('input')
    await inputs[0].setValue('無網路品項')
    await inputs[1].setValue('66')
    await sheet.find('.w-sheet-btn--primary').trigger('click')
    expect(wrapper.find('.w-sheet[aria-label="新增追蹤"]').exists()).toBe(false)
    expect(wrapper.findAll('.w-cards-item')).toHaveLength(1)
    wrapper.unmount()
  })

  it('chips disable + hint when the 品名 matches no catalog product', async () => {
    const wrapper = mount(WatchMobile, { props: { list: [] } })
    const sheet = await openAddSheet(wrapper)
    // fresh open (empty 品名) → no reference → disabled + hint
    expect(sheet.findAll('.w-preset').map((c) => c.element.disabled)).toEqual([true, true, true])
    expect(sheet.find('.w-preset-hint').exists()).toBe(true)
    expect(sheet.find('.w-preset-hint').text()).toBe('找不到參考價，請手動輸入目標價')
    // a name that matches nothing stays disabled
    await sheet.findAll('input')[0].setValue('完全不存在的商品ZZZ')
    expect(sheet.findAll('.w-preset').map((c) => c.element.disabled)).toEqual([true, true, true])
    wrapper.unmount()
  })

  it('chips fill 現價 / 現價 -10% / 歷史最低 from the matched catalog product', async () => {
    const wrapper = mount(WatchMobile, { props: { list: [] } })
    const sheet = await openAddSheet(wrapper)
    // ANKER A2674 (sku 149699): catalog price 1369, history low 1069.
    await sheet.findAll('input')[0].setValue('A2674')
    const chips = sheet.findAll('.w-preset')
    expect(chips.map((c) => c.element.disabled)).toEqual([false, false, false])
    expect(sheet.find('.w-preset-hint').exists()).toBe(false)
    const target = sheet.findAll('input')[1]
    await chips[2].trigger('click') // 現價
    expect(target.element.value).toBe('1369')
    await chips[1].trigger('click') // 現價 -10% → round(1369 * 0.9)
    expect(target.element.value).toBe('1232')
    await chips[0].trigger('click') // 歷史最低 (has history → 1069)
    expect(target.element.value).toBe('1069')
    wrapper.unmount()
  })

  it('歷史最低 falls back to 現價 when the match has no history row', async () => {
    const wrapper = mount(WatchMobile, { props: { list: [] } })
    const sheet = await openAddSheet(wrapper)
    // 雀巢奇巧禮盒組 (sku 160099): priced 929, NO history record → low is null.
    await sheet
      .findAll('input')[0]
      .setValue('雀巢奇巧 F1 賽車巧克力+不鏽鋼隨行杯禮盒組 29公克 X 16入')
    const chips = sheet.findAll('.w-preset')
    expect(chips.map((c) => c.element.disabled)).toEqual([false, false, false])
    await chips[0].trigger('click') // 歷史最低 → falls back to 現價
    expect(sheet.findAll('input')[1].element.value).toBe('929')
    wrapper.unmount()
  })

  it('Escape and 取消 close the sheet without adding', async () => {
    globalThis.fetch = vi.fn()
    const wrapper = mount(WatchMobile, { props: { list: [] } })
    const sheet = await openAddSheet(wrapper)
    await sheet.trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('.w-sheet[aria-label="新增追蹤"]').exists()).toBe(false)
    expect(wrapper.findAll('.w-cards-item')).toHaveLength(0)
    expect(globalThis.fetch).not.toHaveBeenCalled()
    const sheet2 = await openAddSheet(wrapper)
    await sheet2.find('.w-sheet-btn:not(.w-sheet-btn--primary)').trigger('click') // 取消
    expect(wrapper.find('.w-sheet[aria-label="新增追蹤"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
