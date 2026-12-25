import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import {
  LIVE_BASE,
  LIVE_PATHS,
  liveMvm,
  liveHistory,
  liveStatus,
  mvmDataState,
  fetchJsonWithTimeout,
  loadLiveData,
  resolveMvmSource,
  resolveHistorySource,
} from '../../src/lib/live-data.js'
import { loadMvmCatalog, onlineRecordBySku } from '../../src/lib/mvm.js'
import { recordBySku } from '../../src/lib/history.js'
import { newArrivals } from '../../src/lib/newarrivals.js'
import MvmCatalog from '../../src/components/MvmCatalog.vue'
import MvmMobileCatalog from '../../src/components/mobile/MvmMobileCatalog.vue'

// #135 方案 D — runtime fetch master 最新資料（raw.githubusercontent.com），
// bundle JSON 降為離線 fallback。這組測試釘住三件事：
//   1. loader 本體：成功/失敗/逾時/shape 驗證/URL 策略；
//   2. live-first 消費者：slot 有值讀 live、無值回落 bundled，且 memo 會因
//      source identity 改變而重建（不會拿舊 memo 冒充新資料）；
//   3. honest 文案：live 成功時 footer 不能再說「離線 baked」。
//
// 合成 fixtures 用 999000x sku（已驗證與 bundled 資料無碰撞）——絕不手改
// 資料檔（bot/CI 管理的 artifact）。
//
// slot 是 module 層 state：每個 case 前後都重置，避免汙染其他測試。

/**  never-resolving fetch（逾時測試用）。 */
const neverFetch = () => new Promise(() => {})

/** 200 + 合法 JSON 的 fake Response。 */
const okJson = (payload) => ({ ok: true, status: 200, json: async () => payload })

const SYN_MVM = {
  tabs: [{ tab_id: 'live-tab', label: '測試檔期', period: '2026-12-01 ~ 12-31', products: [] }],
  price_types: {},
  source_date: '2099-01-01',
}
const SYN_HIST = {
  items: [{ sku: 9990001, name: '測試品', current: 100, first_seen: '2026-12-20T00:00:00Z' }],
  count: 1,
}

beforeEach(() => {
  liveMvm.value = null
  liveHistory.value = null
  liveStatus.value = 'idle'
})
afterEach(() => {
  liveMvm.value = null
  liveHistory.value = null
  liveStatus.value = 'idle'
})

describe('fetchJsonWithTimeout — 逾時/失敗永不靜默', () => {
  it('200 → parsed JSON', async () => {
    const got = await fetchJsonWithTimeout('https://example.test/x.json', {
      fetchImpl: async () => okJson({ hello: 1 }),
    })
    expect(got).toEqual({ hello: 1 })
  })

  it('非 2xx → throws（不回落、不靜默）', async () => {
    await expect(
      fetchJsonWithTimeout('https://example.test/x.json', {
        fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }),
      }),
    ).rejects.toThrow(/404/)
  })

  it('網路錯誤 → throws（由呼叫端 allSettled 接住）', async () => {
    await expect(
      fetchJsonWithTimeout('https://example.test/x.json', {
        fetchImpl: async () => {
          throw new Error('network down')
        },
      }),
    ).rejects.toThrow('network down')
  })

  it('fetch 永不 resolve → 逾時 rejects（TimeoutError），不弔死', async () => {
    await expect(
      fetchJsonWithTimeout('https://example.test/x.json', {
        timeoutMs: 30,
        fetchImpl: neverFetch,
      }),
    ).rejects.toThrow(/timeout after 30ms/)
  })

  it('fetch 不存在 → throws fetch unavailable（無 fetch 環境）', async () => {
    const orig = globalThis.fetch
    globalThis.fetch = undefined // 模擬無 fetch 環境（delete 可能因 non-configurable 拋錯）
    try {
      await expect(fetchJsonWithTimeout('https://example.test/x.json')).rejects.toThrow(
        'fetch unavailable',
      )
    } finally {
      globalThis.fetch = orig
    }
  })

  it('request 帶 cache: no-store（繞過 raw.githubusercontent 的 max-age=300）', async () => {
    let seenInit = null
    await fetchJsonWithTimeout('https://example.test/x.json', {
      fetchImpl: async (_url, init) => {
        seenInit = init
        return okJson({})
      },
    })
    expect(seenInit.cache).toBe('no-store')
  })
})

describe('loadLiveData — bootstrap：成功填 slot、失敗留 null、永不 throws', () => {
  it('兩個都成功 → slot 填入、status live、回傳 payload', async () => {
    const result = await loadLiveData({
      fetchImpl: async (url) => (url.endsWith('mvm.json') ? okJson(SYN_MVM) : okJson(SYN_HIST)),
    })
    expect(result.status).toBe('live')
    expect(result.mvm).toEqual(SYN_MVM)
    expect(result.history).toEqual(SYN_HIST)
    expect(liveMvm.value).toEqual(SYN_MVM)
    expect(liveHistory.value).toEqual(SYN_HIST)
    expect(liveStatus.value).toBe('live')
  })

  it('兩個都失敗 → slot 留 null、status fallback（消費者回落 bundled）', async () => {
    const result = await loadLiveData({
      fetchImpl: async () => {
        throw new Error('offline')
      },
    })
    expect(result.status).toBe('fallback')
    expect(result.mvm).toBeNull()
    expect(result.history).toBeNull()
    expect(liveMvm.value).toBeNull()
    expect(liveHistory.value).toBeNull()
  })

  it('部分成功（mvm ok / history fail）→ 各自獨立回落，status 仍 live', async () => {
    const result = await loadLiveData({
      fetchImpl: async (url) => {
        if (url.endsWith('mvm.json')) return okJson(SYN_MVM)
        throw new Error('history 404')
      },
    })
    expect(result.mvm).toEqual(SYN_MVM)
    expect(result.history).toBeNull()
    expect(result.status).toBe('live') // 至少一個 slot 有值
    expect(liveHistory.value).toBeNull()
  })

  it('200 + 垃圾（無 tabs/items 陣列）→ 不汙染 slot（shape 驗證）', async () => {
    const result = await loadLiveData({
      fetchImpl: async () => okJson({ hello: 'not a catalog' }),
    })
    expect(result.status).toBe('fallback')
    expect(liveMvm.value).toBeNull()
    expect(liveHistory.value).toBeNull()
  })

  it('fetch 永不 resolve → 逾時後 status fallback，不弔死 app', async () => {
    const result = await loadLiveData({ timeoutMs: 30, fetchImpl: neverFetch })
    expect(result.status).toBe('fallback')
    expect(liveMvm.value).toBeNull()
  })

  it('預設 URL 指向 master 的兩個 bot 每日更新路徑（#135 URL 策略）', async () => {
    const seen = []
    await loadLiveData({
      fetchImpl: async (url) => {
        seen.push(url)
        return okJson({}) // 垃圾 payload——這裡只釘 URL
      },
    })
    expect(seen).toEqual([
      LIVE_BASE + LIVE_PATHS.mvm,
      LIVE_BASE + LIVE_PATHS.history,
    ])
    expect(LIVE_BASE).toBe('https://raw.githubusercontent.com/kimifinal/price-monitor-pwa/master/')
    // mvm ← refresh_mvm.py（FRONTEND_BAKE）；history ← refresh_snapshot.py
    // （FRONTEND_SNAPSHOT）。src/data/costco-history.json 是 #55 凍結副本，
    // bot 不更新——不該出現在 fetch 清單裡。
    expect(LIVE_PATHS.mvm).toBe('frontend/src/data/mvm.json')
    expect(LIVE_PATHS.history).toBe('frontend/public/snapshot/costco-history.json')
  })
})

describe('mvmDataState — per-MVM honest 狀態（history 成功不等於 MVM live）', () => {
  it('idle + 無 slot → fallback（還沒開始，畫面上就是 bundled）', () => {
    liveStatus.value = 'idle'
    expect(mvmDataState.value).toBe('fallback')
  })

  it('loading → loading（更新中）', () => {
    liveStatus.value = 'loading'
    expect(mvmDataState.value).toBe('loading')
  })

  it('liveMvm 填入 → live（不能再說「離線 baked」）', () => {
    liveMvm.value = SYN_MVM
    liveStatus.value = 'live'
    expect(mvmDataState.value).toBe('live')
  })

  it('只有 history 成功 → MVM 仍 fallback（誠實：目錄是 bundled 的）', () => {
    liveHistory.value = SYN_HIST
    liveStatus.value = 'live'
    expect(mvmDataState.value).toBe('fallback')
  })
})

describe('resolveMvmSource / resolveHistorySource — live-first + 防禦性回落', () => {
  it('slot null → 回傳 bundled fallback（同一 identity）', () => {
    const bundled = { tabs: [] }
    expect(resolveMvmSource(bundled)).toBe(bundled)
    const hist = { items: [] }
    expect(resolveHistorySource(hist)).toBe(hist)
  })

  it('slot 有合法 payload → 回傳 live（identity 不同 → memo 失效鍵改變）', () => {
    liveMvm.value = SYN_MVM
    expect(resolveMvmSource({ tabs: [] })).toBe(SYN_MVM)
    liveHistory.value = SYN_HIST
    expect(resolveHistorySource({ items: [] })).toBe(SYN_HIST)
  })

  it('slot 被塞進非預期 shape → 防禦性回落 bundled（gate 19：不炸）', () => {
    liveMvm.value = { nope: true }
    expect(resolveMvmSource({ tabs: [] })).toEqual({ tabs: [] })
    liveHistory.value = 'junk'
    expect(resolveHistorySource({ items: [] })).toEqual({ items: [] })
  })
})

describe('live-first 消費者 — slot 換來源時讀到 live、重置後回落 bundled', () => {
  it('loadMvmCatalog：live slot → live tabs/sourceDate；重置 → bundled', () => {
    const bundled = loadMvmCatalog()
    expect(bundled.sourceDate).not.toBe('2099-01-01')

    liveMvm.value = SYN_MVM
    const live = loadMvmCatalog()
    expect(live.sourceDate).toBe('2099-01-01')
    expect(live.tabs[0].tab_id).toBe('live-tab')

    liveMvm.value = null
    expect(loadMvmCatalog().sourceDate).toBe(bundled.sourceDate)
  })

  it('loadMvmCatalog：tabs 混進 null/字串壞元素 → 丟棄壞的、序列變短不崩潰（#135 gate 19）', () => {
    // shape gate 只檢查 Array.isArray(tabs)——live payload 的壞元素會直達這裡。
    // map 會讀 t.products：沒有 filter 的話，一個 null 就讓 computed 在 render
    // 期 throw（App.vue 白畫面）。釘住「序列變短而非崩潰」的降級契約。
    liveMvm.value = {
      tabs: [null, 'junk', 42, { tab_id: 'ok-1', label: '正常檔期', products: [] }],
      price_types: {},
      source_date: '2099-01-01',
    }
    const catalog = loadMvmCatalog()
    expect(catalog.tabs).toHaveLength(1)
    expect(catalog.tabs[0].tab_id).toBe('ok-1')

    liveMvm.value = null
    expect(loadMvmCatalog().tabs.some((t) => t.tab_id === 'ok-1')).toBe(false)
  })

  it('recordBySku：live slot → live record；重置 → null（memo 因 source identity 改變而重建）', () => {
    // 先建立 bundled memo（9990001 不在 bundled → null）
    expect(recordBySku(9990001)).toBeNull()

    liveHistory.value = SYN_HIST
    const rec = recordBySku(9990001)
    expect(rec).not.toBeNull()
    expect(rec.sku).toBe(9990001)

    // 重置 slot → source identity 變回 bundled → memo 重建 → again null。
    // 這釘住「不會拿舊 memo（live 建的）冒充 bundled 查詢結果」。
    liveHistory.value = null
    expect(recordBySku(9990001)).toBeNull()
  })

  it('onlineRecordBySku：live mvm 檔期點 → 真實 series；重置 → null', () => {
    expect(onlineRecordBySku(9990002)).toBeNull()

    liveMvm.value = {
      tabs: [
        {
          tab_id: 'live-tab',
          // 與 bundled mvm.json 同格式：start 全日期 + end MM/DD（斜線）。
          // parsePeriodEnd 只認這兩種格式——dash 結尾的 '12-31' 會解析失敗。
          period: '2026-12-01 ~ 12/31',
          products: [{ sku: 9990002, orig: 100, promo: 80, type: 'a' }],
        },
      ],
      price_types: {},
      source_date: '2099-01-01',
    }
    const rec = onlineRecordBySku(9990002)
    expect(rec).not.toBeNull()
    expect(rec.hasSeries).toBe(true)
    expect(rec.points).toBe(2) // 原價 at start + 促價 at end
    expect(rec.current).toBe(80)

    liveMvm.value = null
    expect(onlineRecordBySku(9990002)).toBeNull()
  })

  it('newArrivals：live slot → 含 live item；重置 → 不含（bundled 無 9990003）', () => {
    const REF = new Date(2026, 11, 25)
    const bundled = newArrivals(30, REF)
    expect(bundled.some((i) => i.sku === 9990003)).toBe(false)

    liveHistory.value = {
      items: [
        { sku: 9990003, name: '新品', current: 50, first_seen: '2026-12-20T00:00:00Z' },
      ],
      count: 1,
    }
    const live = newArrivals(30, REF)
    expect(live.some((i) => i.sku === 9990003)).toBe(true)

    liveHistory.value = null
    expect(newArrivals(30, REF).some((i) => i.sku === 9990003)).toBe(false)
  })
})

describe('honest footer — dataState 反映實際載入來源（live 不說離線 baked）', () => {
  const baseProps = { tabs: [], priceTypes: {}, sourceDate: '2026-12-25' }

  it('MvmCatalog：live → 「master 最新」且無「離線 baked」', () => {
    const w = mount(MvmCatalog, { props: { ...baseProps, dataState: 'live' } })
    const foot = w.find('.mvm-foot').text()
    expect(foot).toContain('2026-12-25')
    expect(foot).toContain('master 最新')
    expect(foot).not.toContain('離線 baked')
    expect(w.find('.mvm-sub').text()).toContain('master 最新')
  })

  it('MvmCatalog：loading → 「更新中」（先 render bundled 的明確跡象）', () => {
    const w = mount(MvmCatalog, { props: { ...baseProps, dataState: 'loading' } })
    const foot = w.find('.mvm-foot').text()
    expect(foot).toContain('更新中')
    expect(foot).not.toContain('master 最新')
  })

  it('MvmCatalog：fallback（含未傳 prop）→ 原文案「離線 baked」', () => {
    const wDefault = mount(MvmCatalog, { props: { ...baseProps } })
    expect(wDefault.find('.mvm-foot').text()).toContain('離線 baked')
    const wFallback = mount(MvmCatalog, { props: { ...baseProps, dataState: 'fallback' } })
    expect(wFallback.find('.mvm-foot').text()).toContain('離線 baked')
  })

  it('MvmCatalog：sourceDate 空 → 只說「圖片欄待補。」不加來源子句', () => {
    const w = mount(MvmCatalog, { props: { tabs: [], priceTypes: {}, sourceDate: '', dataState: 'live' } })
    const foot = w.find('.mvm-foot').text()
    expect(foot).toBe('圖片欄待補。')
    expect(foot).not.toContain('資料於')
  })

  it('MvmMobileCatalog：三態 footer 同款語意', () => {
    const mProps = { ...baseProps, refDate: new Date(2026, 11, 25) }
    const live = mount(MvmMobileCatalog, { props: { ...mProps, dataState: 'live' } })
    expect(live.find('.mvm-foot').text()).toContain('master 最新')
    expect(live.find('.mvm-foot').text()).not.toContain('離線 baked')

    const loading = mount(MvmMobileCatalog, { props: { ...mProps, dataState: 'loading' } })
    expect(loading.find('.mvm-foot').text()).toContain('更新中')

    const fallback = mount(MvmMobileCatalog, { props: { ...mProps } })
    expect(fallback.find('.mvm-foot').text()).toContain('離線 baked')
  })
})
