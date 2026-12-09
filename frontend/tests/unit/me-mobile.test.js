import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import MeMobile from '../../src/components/mobile/MeMobile.vue'

// #66 — the 我的 (Profile) tab's 3 cards (追蹤概覽 / 我的資料&隱私 / 關於).
// The data layer (storage.js / watchlist.js / watch.js) is mocked so the test
// OWNS the watchlist and never touches real localStorage; the component still
// loads the real baked catalog (lib/catalog.js, runs fine under jsdom). The
// enriched verdicts are injected via a mocked enrichWatchList so the 3 stat tiles
// are deterministic (4 追蹤中 / 1 已達標 / 2 接近高點, per the issue).
vi.mock('../../src/lib/storage.js', () => ({
  saveItems: vi.fn(),
  getItems: vi.fn(() => []),
}))
vi.mock('../../src/lib/watchlist.js', () => ({
  loadWatchlist: vi.fn(() => []),
  saveWatchlist: vi.fn(),
  deserializeWatchlist: vi.fn(() => ({ entries: [], errors: [] })),
  buildExportBlob: vi.fn(() => null),
  // #82: the reactive store (lib/watchlist-store.js) composes on watchlist.js,
  // so its seed() path needs cloneWatchlist too. A faithful-enough clone for
  // these tests: keep every field (the mocked enricher reads _hit/_level).
  cloneWatchlist: (entries) =>
    (Array.isArray(entries) ? entries : []).map((e) => ({ ...e })),
}))
vi.mock('../../src/lib/watch.js', () => ({
  // A controlled enricher: each raw item carries `_hit` / `_level` so the stat
  // counts are exact. The component only consumes `hit` + `verdict.level`.
  enrichWatchList: (list) =>
    (list || [])
      .filter(Boolean)
      .map((raw) => ({
        sku: raw.sku,
        name: raw.name ?? 'N/A',
        hit: !!raw._hit,
        verdict: {
          level: raw._level ?? 'muted',
          text: raw._level === 'warn' ? '接近高點' : '無歷史資料',
        },
      })),
}))

// 4 追蹤中 / 1 已達標 / 2 接近高點 — the issue's worked example.
const LIST = [
  { sku: 1, _hit: true, _level: 'low' },
  { sku: 2, _level: 'warn' },
  { sku: 3, _level: 'warn' },
  { sku: 4, _level: 'flat' },
]

const mountMe = (list = LIST) => mount(MeMobile, { props: { list } })

describe('MeMobile.vue — 我的 tab, 3 cards (追蹤概覽 / 我的資料&隱私 / 關於)', () => {
  it('renders all three cards on the cream field', () => {
    const w = mountMe()
    expect(w.find('.me-list').exists()).toBe(true)
    // 追蹤概覽 — the 3 stat tiles
    expect(w.find('.me-stat-grid').exists()).toBe(true)
    expect(w.find('[data-stat="total"]').exists()).toBe(true)
    expect(w.find('[data-stat="reached"]').exists()).toBe(true)
    expect(w.find('[data-stat="nearHigh"]').exists()).toBe(true)
    expect(w.text()).toContain('追蹤中')
    expect(w.text()).toContain('已達標')
    expect(w.text()).toContain('接近高點')
    // 我的資料 / 隱私 — the 5 rows
    for (const act of ['backup', 'restore', 'clear', 'storage', 'offline']) {
      expect(w.find(`[data-act="${act}"]`).exists()).toBe(true)
    }
    expect(w.text()).toContain('備份資料')
    expect(w.text()).toContain('清除本地資料')
    // 關於
    expect(w.text()).toContain('關於')
    expect(w.text()).toContain('1.0.0')
    expect(w.text()).toContain('Costco 全庫')
  })

  it('the 追蹤概覽 stat tiles count from the enriched watchlist (4 / 1 / 2)', () => {
    const w = mountMe()
    expect(w.find('[data-stat="total"]').text()).toBe('4') // 追蹤中
    expect(w.find('[data-stat="reached"]').text()).toBe('1') // 已達標 (hit)
    expect(w.find('[data-stat="nearHigh"]').text()).toBe('2') // 接近高點 (warn)
  })

  it('an empty watchlist shows the 尚未追蹤 empty state and 0/0/0', () => {
    const w = mountMe([])
    expect(w.find('.me-sec-sub').text()).toContain('尚未追蹤任何商品')
    expect(w.find('[data-stat="total"]').text()).toBe('0')
    expect(w.find('[data-stat="reached"]').text()).toBe('0')
    expect(w.find('[data-stat="nearHigh"]').text()).toBe('0')
  })

  it('清除本地資料 is a two-step arm → bottom-sheet confirm; 取消 keeps the data', async () => {
    const w = mountMe()
    // first tap arms the row (decaying progress bar; not yet destructive)
    await w.find('[data-act="clear"]').trigger('click')
    expect(w.find('.me-row--armed').exists()).toBe(true)
    expect(w.text()).toContain('再按一次以清除')
    // second tap opens the confirmation bottom sheet
    await w.find('[data-act="clear"]').trigger('click')
    expect(w.find('.me-sheet').exists()).toBe(true)
    expect(w.find('.me-sheet').text()).toContain('清除所有本地資料')
    // 取消 closes the sheet and keeps the watchlist intact
    await w.find('.me-sheet-btn').trigger('click')
    expect(w.find('.me-sheet').exists()).toBe(false)
    expect(w.find('[data-stat="total"]').text()).toBe('4')
  })

  it('確定清除 wipes the local watchlist (the data layer, not fabricated)', async () => {
    const w = mountMe()
    await w.find('[data-act="clear"]').trigger('click') // arm
    await w.find('[data-act="clear"]').trigger('click') // open sheet
    await w.find('.me-sheet-btn--danger').trigger('click') // 確定清除
    expect(w.find('.me-sheet').exists()).toBe(false)
    expect(w.find('[data-stat="total"]').text()).toBe('0')
    expect(w.find('.me-sec-sub').exists()).toBe(true)
  })

  it('還原 wires a hidden JSON file input; 備份 / 儲存空間 / 離線狀態 rows render', () => {
    const w = mountMe()
    // the 還原 row drives a hidden file input (import a JSON watchlist)
    expect(w.find('input[type="file"]').exists()).toBe(true)
    // 儲存空間 reports real usage (measurable in jsdom); 離線狀態 shows a badge
    expect(w.find('[data-act="storage"]').exists()).toBe(true)
    expect(w.find('[data-act="offline"]').exists()).toBe(true)
    // a status badge is always rendered (online / offline / N/A)
    expect(
      w.find('.me-badge--online').exists() ||
        w.find('.me-badge--offline').exists() ||
        w.find('.me-badge--na').exists(),
    ).toBe(true)
  })

  it('關於 links the Changelog externally (does not inline changelog content)', () => {
    const w = mountMe()
    const link = w.find('a.me-about-row')
    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toMatch(/releases/)
    expect(link.attributes('target')).toBe('_blank')
    expect(w.text()).toContain('檢視 Changelog')
  })
})
