/**
 * hero-campaigns.test.js — #137: hero 活動並列 chip／過期排除／預設選中優先序／
 * graceful empty 回落／live-data shape 相容。
 *
 * 全部合成 fixtures（baked artifacts 由 CI/bot 管理——這裡絕不碰）；「今天」
 * 用 refDate/fake timers 錨定，不等真實日期。
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import {
  loadMvmCatalog,
  activeHeroCampaigns,
  defaultActiveTabForToday,
  periodShort,
  sectionHeader,
} from '../../src/lib/mvm.js'
import { liveMvm, loadLiveData } from '../../src/lib/live-data.js'
import MvmMobileCatalog from '../../src/components/mobile/MvmMobileCatalog.vue'
import MvmCatalog from '../../src/components/MvmCatalog.vue'

/** 200 + 合法 JSON 的 fake Response（與 live-data.test.js 同款）。 */
const okJson = (payload) => ({ ok: true, status: 200, json: async () => payload })

const REF = new Date(2026, 11, 25) // 2026-12-25 — 耶誕活動期間內

const PROD = { sku: 111136, name: '測試商品', orig: 100, promo: 80, discount: 20 }

const LIVE_CAMPAIGN = {
  tab_id: 'hero-christmas',
  label: '聖誕倒數',
  source: 'hero',
  period: '2026-12-14 ~ 12/27',
  products: [PROD],
}
const EXPIRED_CAMPAIGN = {
  tab_id: 'hero-old',
  label: '過期活動',
  source: 'hero',
  period: '2026-10-01 ~ 10/07',
  products: [],
}
const NO_PERIOD_CAMPAIGN = {
  tab_id: 'hero-ghost',
  label: '幽靈',
  source: 'hero',
  period: '',
  products: [],
}
const CROSS_YEAR_CAMPAIGN = {
  tab_id: 'hero-ny',
  label: '跨年',
  source: 'hero',
  period: '2026-12-28 ~ 2027/1/3',
  products: [{ ...PROD, sku: 444444 }],
}
const EMPTY_CAMPAIGN = {
  tab_id: 'hero-empty',
  label: '無品項',
  source: 'hero',
  period: '2026-12-01 ~ 12/31',
  products: [],
}
const REMOVED_CAMPAIGN = { ...LIVE_CAMPAIGN, tab_id: 'hero-removed', removed: true }

const MVM_OPEN = {
  tab_id: 'mvm-open',
  label: '進行中檔期',
  period: '2026-12-20 ~ 12/30',
  products: [{ ...PROD, sku: 1 }],
}
const MVM_EXPIRED = {
  tab_id: 'mvm-expired',
  label: '已過期檔期',
  period: '2026-10-01 ~ 10/07',
  products: [{ ...PROD, sku: 2 }],
}

// ---------------------------------------------------------------------------
// activeHeroCampaigns — 過期/無期間/removed 排除（#11、#131 教訓防線）
// ---------------------------------------------------------------------------
describe('activeHeroCampaigns — #137 排除規則', () => {
  it('保留有效活動；排除過期/無期間/removed/非 object', () => {
    const kept = activeHeroCampaigns(
      [LIVE_CAMPAIGN, EXPIRED_CAMPAIGN, NO_PERIOD_CAMPAIGN, REMOVED_CAMPAIGN, null, 'x'],
      REF,
    )
    expect(kept).toEqual([LIVE_CAMPAIGN])
  })

  it('跨年活動：結束日帶年——2027-01-01 仍有效、2027-01-04 已過期', () => {
    const at = (d) => activeHeroCampaigns([CROSS_YEAR_CAMPAIGN], d)
    expect(at(new Date(2027, 0, 1))).toHaveLength(1)
    expect(at(new Date(2027, 0, 4))).toHaveLength(0)
  })

  it('非陣列輸入 → []（gate 19：不炸）；永不 mutate 輸入', () => {
    expect(activeHeroCampaigns(null)).toEqual([])
    expect(activeHeroCampaigns(undefined)).toEqual([])
    const input = [LIVE_CAMPAIGN]
    activeHeroCampaigns(input, REF)
    expect(input).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------
// loadMvmCatalog — campaigns 正規化（#137 bake shape、#135 live-first 同源）
// ---------------------------------------------------------------------------
describe('loadMvmCatalog — campaigns 區塊', () => {
  beforeEach(() => {
    liveMvm.value = null
  })
  afterEach(() => {
    liveMvm.value = null
  })

  it('live payload 帶 campaigns → 與 tabs 同款正規化（丟非 object、補 products）', () => {
    liveMvm.value = {
      tabs: [null, 'x', { tab_id: 't' }],
      campaigns: [null, 'y', { tab_id: 'hero-x' }],
    }
    const c = loadMvmCatalog()
    expect(c.tabs).toHaveLength(1)
    expect(c.campaigns).toEqual([{ tab_id: 'hero-x', products: [] }])
  })

  it('bundled bake 無 campaigns key → []（向後相容：舊消費者零差異）', () => {
    const c = loadMvmCatalog()
    expect(Array.isArray(c.campaigns)).toBe(true)
    expect(c.campaigns).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// defaultActiveTabForToday — #12 優先序：有效 MVM 檔期 > 有效 hero 活動
// ---------------------------------------------------------------------------
describe('defaultActiveTabForToday — #12 預設選中優先序', () => {
  it('有效 MVM 檔期與有效 hero 並存 → 檔期優先', () => {
    expect(
      defaultActiveTabForToday([MVM_OPEN], '', REF, [LIVE_CAMPAIGN]),
    ).toBe('mvm-open')
  })

  it('MVM 全過期 → 首屏讓給有效 hero 活動', () => {
    expect(
      defaultActiveTabForToday([MVM_EXPIRED], '', REF, [LIVE_CAMPAIGN]),
    ).toBe('hero-christmas')
  })

  it('hero 未開始（#96 MF-1 同規則）→ 不搶首屏，落回舊 fallback', () => {
    const got = defaultActiveTabForToday([MVM_EXPIRED], '', REF, [CROSS_YEAR_CAMPAIGN])
    expect(got).not.toBe('hero-ny')
  })

  it('hero 無品項 → 不搶首屏（與檔期同規則）', () => {
    expect(
      defaultActiveTabForToday([MVM_EXPIRED], '', REF, [EMPTY_CAMPAIGN]),
    ).toBe('mvm-expired')
  })

  it('initialTab 指名有效 hero 活動 → 它當選（搜尋跳轉/deep link）', () => {
    expect(
      defaultActiveTabForToday([MVM_OPEN], 'hero-christmas', REF, [LIVE_CAMPAIGN]),
    ).toBe('hero-christmas')
  })

  it('initialTab 指名過期 hero 活動 → 不認，落回優先序', () => {
    expect(
      defaultActiveTabForToday([MVM_EXPIRED], 'hero-old', REF, [EXPIRED_CAMPAIGN]),
    ).toBe('mvm-expired')
  })

  it('campaigns 不傳 → 行為與 #137 前完全相同（向後相容）', () => {
    expect(defaultActiveTabForToday([MVM_OPEN], '')).toBe('mvm-open')
    expect(defaultActiveTabForToday([MVM_EXPIRED], '')).toBe('mvm-expired')
    expect(defaultActiveTabForToday([], '', REF, [LIVE_CAMPAIGN])).toBe('hero-christmas')
  })
})

// ---------------------------------------------------------------------------
// periodShort/sectionHeader — campaign shape（#10 chip 須含標題＋期間）
// ---------------------------------------------------------------------------
describe('periodShort/sectionHeader — campaign shape', () => {
  it('periodShort 含期間（chip 下排；dash 年格式整體通過＝與 MVM bake 一致）', () => {
    const s = periodShort(LIVE_CAMPAIGN)
    expect(s).toContain('2026-12-14')
    expect(s).toContain('12/27')
  })

  it('sectionHeader 含標題＋期間＋剩 K 天', () => {
    const h = sectionHeader(LIVE_CAMPAIGN, REF)
    expect(h.text).toContain('聖誕倒數')
    expect(h.text).toContain('12/27')
    expect(h.daysLeft).toBe(2)
  })
})

// ---------------------------------------------------------------------------
// MvmMobileCatalog — 並列 chip 列（Kimi 拍板）＋graceful empty 最後防線
// ---------------------------------------------------------------------------
describe('MvmMobileCatalog — #137 並列 chip', () => {
  const mountMobile = (props) =>
    mount(MvmMobileCatalog, {
      props: { priceTypes: {}, refDate: REF, ...props },
    })

  it('僅 hero 活動 → chip 渲染（標題＋期間）、非 graceful empty', () => {
    const w = mountMobile({ tabs: [], campaigns: [LIVE_CAMPAIGN] })
    const chips = w.findAll('.mvm-chip')
    expect(chips).toHaveLength(1)
    expect(chips[0].attributes('data-tab-id')).toBe('hero-christmas')
    expect(chips[0].text()).toContain('聖誕倒數')
    expect(chips[0].text()).toContain('12/27')
    expect(w.find('.mvm-empty-all').exists()).toBe(false)
    expect(w.find('[data-mvm-section-title]').text()).toContain('聖誕倒數')
  })

  it('MVM 全過期＋無 hero → graceful empty（#13 最後防線）', () => {
    const w = mountMobile({ tabs: [MVM_EXPIRED], campaigns: [] })
    expect(w.find('.mvm-empty-all').exists()).toBe(true)
    expect(w.find('.mvm-empty-all').text()).toContain('目前無進行中檔期')
  })

  it('並列：MVM open 在前、hero 在後；過期/無期間 hero 不渲染', () => {
    const w = mountMobile({
      tabs: [MVM_EXPIRED, MVM_OPEN],
      campaigns: [LIVE_CAMPAIGN, EXPIRED_CAMPAIGN, NO_PERIOD_CAMPAIGN],
    })
    const chips = w.findAll('.mvm-chip')
    expect(chips).toHaveLength(2)
    expect(chips[0].attributes('data-tab-id')).toBe('mvm-open')
    expect(chips[1].attributes('data-tab-id')).toBe('hero-christmas')
    // 預設選中＝有效檔期（#12）
    expect(chips[0].classes()).toContain('is-active')
  })

  it('點 hero chip → 其品項/標題成為主內容', async () => {
    const w = mountMobile({ tabs: [MVM_EXPIRED], campaigns: [LIVE_CAMPAIGN] })
    // 無 open MVM → 預設即 hero；再點一次確認選中鏈路
    await w.findAll('.mvm-chip')[0].trigger('click')
    expect(w.find('[data-mvm-section-title]').text()).toContain('聖誕倒數')
    expect(w.find('.mvm-empty-all').exists()).toBe(false)
  })

  it('campaigns 不傳 → chip 列與 #137 前相同（向後相容 regression）', () => {
    const w = mountMobile({ tabs: [MVM_OPEN] })
    expect(w.findAll('.mvm-chip')).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------
// MvmCatalog（桌面）— 並列 chip 列
// ---------------------------------------------------------------------------
describe('MvmCatalog — #137 並列 chip（桌面）', () => {
  beforeAll(() => {
    vi.useFakeTimers()
    // 單個 Date 參數——vi.setSystemTime 只收單值（number|Date|string）；
    // 多參數形式會被當成 epoch 毫秒數（1970），期間判斷全失真。
    vi.setSystemTime(new Date(2026, 11, 25, 12, 0, 0)) // 2026-12-25
  })
  afterAll(() => {
    vi.useRealTimers()
  })

  it('MVM 全過期＋有效 hero → 首屏＝hero chip，chip 列並列', () => {
    const w = mount(MvmCatalog, {
      props: { tabs: [MVM_EXPIRED], campaigns: [LIVE_CAMPAIGN], priceTypes: {} },
    })
    const tabs = w.findAll('.mvm-tab')
    expect(tabs).toHaveLength(2)
    const active = w.find('.mvm-tab.is-active')
    expect(active.text()).toContain('聖誕倒數')
  })

  it('過期/無期間 hero 不渲染 chip', () => {
    const w = mount(MvmCatalog, {
      props: {
        tabs: [MVM_OPEN],
        campaigns: [EXPIRED_CAMPAIGN, NO_PERIOD_CAMPAIGN],
        priceTypes: {},
      },
    })
    expect(w.findAll('.mvm-tab')).toHaveLength(1)
  })

  it('campaigns 不傳 → chip 列與 #137 前相同（向後相容 regression）', () => {
    const w = mount(MvmCatalog, {
      props: { tabs: [MVM_OPEN, MVM_EXPIRED], priceTypes: {} },
    })
    expect(w.findAll('.mvm-tab')).toHaveLength(2)
  })
})

// ---------------------------------------------------------------------------
// live-data shape 相容（#14：新 shape 被接受、hero bake 經同一管線自動帶到）
// ---------------------------------------------------------------------------
describe('live-data shape 相容 — #14', () => {
  beforeEach(() => {
    liveMvm.value = null
  })
  afterEach(() => {
    liveMvm.value = null
  })

  it('loadLiveData 接受帶 campaigns 的 payload（shape 驗證只要求 tabs 陣列）', async () => {
    const payload = {
      tabs: [{ tab_id: 'live-tab', label: '測試', period: '2026-12-01 ~ 12-31', products: [] }],
      campaigns: [LIVE_CAMPAIGN],
      source_date: '2026-12-25',
    }
    const res = await loadLiveData({
      fetchImpl: async (url) =>
        okJson(String(url).includes('mvm') ? payload : { items: [] }),
    })
    expect(res.mvm).toBe(payload) // 整個 payload 入 slot（campaigns 同源帶到）
    expect(loadMvmCatalog().campaigns).toEqual([LIVE_CAMPAIGN])
  })

  it('無 campaigns 的舊 payload → 行為不變（向後相容）', async () => {
    const payload = { tabs: [], source_date: '2026-12-25' }
    const res = await loadLiveData({
      fetchImpl: async (url) =>
        okJson(String(url).includes('mvm') ? payload : { items: [] }),
    })
    expect(res.mvm).toBe(payload)
    expect(loadMvmCatalog().campaigns).toEqual([])
  })
})