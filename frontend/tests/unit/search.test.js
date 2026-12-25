// search.js 的 vitest 覆蓋（#101）：品名模糊比對（不區分大小寫）＋
// 全庫 catalog / MVM tabs 兩種資料形的過濾純函數。
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import {
  matchSearch,
  filterCatalog,
  filterMvmTabs,
  resolveMvmJump,
} from '../../src/lib/search.js'
import { loadMvmCatalog, activePeriods } from '../../src/lib/mvm.js'
import MobileApp from '../../src/components/mobile/MobileApp.vue'
import CatalogMobile from '../../src/components/mobile/CatalogMobile.vue'
import MvmMobileCatalog from '../../src/components/mobile/MvmMobileCatalog.vue'

const P = (o = {}) => ({ sku: 's', name: '商品', ...o })

// #130 檔期 lifecycle 容忍：下方多組測試共用的資料新鮮度前提是「今日預設檔期
// 有可渲染品」。MvmMobileCatalog 只渲染 OPEN 檔期（activePeriods 丟棄已過期），
// 首屏 tab 解析為首個有品的 OPEN 檔期、無則首個 OPEN 檔期——故前提等價於
// 「任一 OPEN 檔期帶品」。檔期 gap 日（所有 OPEN 檔期皆為敬請期待 0 筆佔位）
// 首屏合法為空，依賴此前提的測試 conditional skip 而非轉紅。
// 不用 defaultActiveTabForToday 當判據：gap 日其 fallback 會指到已過期（可能
// 帶品）的檔期而過報前提成立；activePeriods 才是與組件渲染同源的判據
// （兩函數簽名皆已核 src/lib/mvm.js）。
// Skip reason（vitest 2.1.8 的 skipIf 無 reason 參數，故寫在此處）：
// 檔期 gap 日：OPEN 檔期無品，data-freshness 前提不成立。
const HAS_LIVE_DEFAULT_PERIOD = activePeriods(loadMvmCatalog().tabs).some(
  (t) => Array.isArray(t.products) && t.products.length > 0,
)

describe('matchSearch', () => {
  it('空/query 為空白 → true（不過濾）', () => {
    expect(matchSearch({ name: 'anything' }, '')).toBe(true)
    expect(matchSearch({ name: 'anything' }, '   ')).toBe(true)
    expect(matchSearch({ name: 'anything' }, null)).toBe(true)
    expect(matchSearch({ name: 'anything' }, undefined)).toBe(true)
  })
  it('品名子字串比對（部分字串命中）', () => {
    expect(matchSearch({ name: '統一發票護貝膜' }, '護貝')).toBe(true)
    expect(matchSearch({ name: '統一發票護貝膜' }, '統一')).toBe(true)
    expect(matchSearch({ name: '統一發票護貝膜' }, '護貝膜x')).toBe(false)
  })
  it('不區分大小寫', () => {
    expect(matchSearch({ name: 'Costco 堅果' }, 'COSTCO')).toBe(true)
    expect(matchSearch({ name: 'costco nuts' }, 'NutS')).toBe(true)
  })
  it('null-safe：name 缺失 → 不命中（除非 query 空）', () => {
    expect(matchSearch(null, 'a')).toBe(false)
    expect(matchSearch(undefined, 'a')).toBe(false)
    expect(matchSearch({ name: 'x' }, '')).toBe(true)
  })
})

describe('filterCatalog', () => {
  const items = () => [
    P({ sku: 1, name: '統一發票護貝膜' }),
    P({ sku: 2, name: 'COSTCO 堅果組合' }),
    P({ sku: 3, name: '沐浴乳' }),
  ]
  it('query 空白 → 原清單全部保留', () => {
    expect(filterCatalog(items(), '')).toHaveLength(3)
    expect(filterCatalog(items(), '  ')).toHaveLength(3)
  })
  it('關鍵字只留品名命中的項目', () => {
    const got = filterCatalog(items(), '護貝')
    expect(got).toHaveLength(1)
    expect(got[0].sku).toBe(1)
  })
  it('大小寫不敏感的跨語關鍵字', () => {
    expect(filterCatalog(items(), 'costco')).toHaveLength(1)
  })
  it('無命中 → 空陣列；非陣列輸入 → 空陣列', () => {
    expect(filterCatalog(items(), '不可能存在的名字')).toHaveLength(0)
    expect(filterCatalog(null, 'x')).toHaveLength(0)
  })
  it('不改動原陣列', () => {
    const orig = items()
    filterCatalog(orig, '護貝')
    expect(orig).toHaveLength(3)
  })
})

describe('filterMvmTabs', () => {
  const tabs = () => [
    { tab_id: 'a', label: '檔期A', products: [P({ sku: 1, name: '統一發票護貝膜' }), P({ sku: 2, name: '沐浴乳' })] },
    { tab_id: 'b', label: '檔期B', products: [P({ sku: 3, name: 'COSTCO 堅果' })] },
  ]
  it('query 空白 → tabs 原樣（products 全保留）', () => {
    const got = filterMvmTabs(tabs(), '')
    expect(got[0].products).toHaveLength(2)
    expect(got[1].products).toHaveLength(1)
  })
  it('每個檔期內的 products 各自模糊比對', () => {
    const got = filterMvmTabs(tabs(), '護貝')
    expect(got).toHaveLength(2) // 檔期骨架保留
    expect(got[0].products).toHaveLength(1)
    expect(got[0].products[0].sku).toBe(1)
    expect(got[1].products).toHaveLength(0)
  })
  it('null-safe：缺 products 的檔期不炸', () => {
    const got = filterMvmTabs([{ tab_id: 'x' }, null], 'a')
    expect(got).toHaveLength(2)
    expect(got[0].products).toEqual([])
  })
  it('非陣列輸入 → 空陣列', () => {
    expect(filterMvmTabs(null, 'x')).toEqual([])
  })
})

describe('MobileApp 頂欄搜尋 — 輸入關鍵字即時過濾清單 (#101)', () => {
  const mountShell = () => mount(MobileApp)

  it('全部 tab：type 關鍵字 → 清單只剩品名命中項', async () => {
    const w = mountShell()
    await w.findAll('.m-tab')[3].trigger('click') // 全部 tab
    const input = w.find('.m-search')
    expect(input.exists()).toBe(true)
    await w.find('[data-seg="online"]').trigger('click') // 線上 mode = 全庫，避免 mode 遮蔽
    const countBefore = w.find('[data-cat-count]').text()
    await input.setValue('鑽石')
    // 計數條即時收縮（5,356→210 筆賣場可購的計數变化），且畫出的卡全命中品名
    expect(w.find('[data-cat-count]').text()).not.toBe(countBefore)
    const names = w.findAll('.m-cat-name').map((n) => n.text())
    expect(names.length).toBeGreaterThan(0)
    expect(names.every((t) => t.includes('鑽石'))).toBe(true)
  })

  it('清空關鍵字 → 計數還原（不過濾）', async () => {
    const w = mountShell()
    await w.findAll('.m-tab')[3].trigger('click')
    const countBefore = w.find('[data-cat-count]').text()
    const input = w.find('.m-search')
    await input.setValue('鑽石')
    expect(w.find('[data-cat-count]').text()).not.toBe(countBefore)
    await input.setValue('')
    expect(w.find('[data-cat-count]').text()).toBe(countBefore)
  })
})

describe('MobileApp 頂欄搜尋 — 不可過濾 tab 停用＋提示 (#112)', () => {
  // 新品／追蹤／我的 tab 的清單不受頂欄搜尋影響（#101 只接 全部／特價）。
  // 「看得見卻打不了字」同樣是「打字無反應」impression——故停用 input 並以
  // placeholder 提示，保持版面穩定（不隱藏）。
  const mountShell = () => mount(MobileApp)

  it('新品 tab：搜索框停用且 placeholder 提示不可搜尋', async () => {
    const w = mountShell()
    await w.findAll('.m-tab')[1].trigger('click') // 新品
    const input = w.find('.m-search')
    expect(input.exists()).toBe(true)
    expect(input.attributes('disabled')).toBeDefined()
    expect(input.attributes('placeholder')).toBe('此頁面不支援搜尋')
  })

  it('追蹤 tab：搜索框停用且 placeholder 提示不可搜尋', async () => {
    const w = mountShell()
    await w.findAll('.m-tab')[2].trigger('click') // 追蹤
    const input = w.find('.m-search')
    expect(input.attributes('disabled')).toBeDefined()
    expect(input.attributes('placeholder')).toBe('此頁面不支援搜尋')
  })

  it('我的 tab：搜索框停用且 placeholder 提示不可搜尋', async () => {
    const w = mountShell()
    await w.findAll('.m-tab')[4].trigger('click') // 我的
    const input = w.find('.m-search')
    expect(input.attributes('disabled')).toBeDefined()
    expect(input.attributes('placeholder')).toBe('此頁面不支援搜尋')
  })

  it('停用 tab 的 placeholder 與可搜尋 tab 不同（提示語意）', async () => {
    const w = mountShell()
    const enabledPlaceholder = w.find('.m-search').attributes('placeholder')
    await w.findAll('.m-tab')[1].trigger('click') // 新品
    expect(w.find('.m-search').attributes('placeholder')).not.toBe(enabledPlaceholder)
  })

  it('全部／特價 tab：搜索框未停用（#101 行為不變）', async () => {
    const w = mountShell() // 預設 特價 tab
    expect(w.find('.m-search').attributes('disabled')).toBeUndefined()
    await w.findAll('.m-tab')[3].trigger('click') // 全部
    expect(w.find('.m-search').attributes('disabled')).toBeUndefined()
  })
})

describe('MobileApp 頂欄搜尋 — 停用狀態延伸＋aria-label (#119)', () => {
  // #119: 鎖住 #112 的延伸面——detail 頁同屬不可過濾（SEARCHABLE_TABS 不含
  // 'detail'），且 aria-label 隨停用狀態變化，避免螢幕報讀被誤導。
  const mountShell = () => mount(MobileApp)

  // #130：需點進 特價 卡片——檔期 gap 日：OPEN 檔期無品，data-freshness 前提不成立。
  it.skipIf(!HAS_LIVE_DEFAULT_PERIOD)('detail 頁：搜索框停用且提示不支援（鎖住 SEARCHABLE_TABS 延伸）', async () => {
    const w = mountShell() // 預設 特價 tab
    await w.find('.m-card').trigger('click') // 進 detail 頁（openDetail）
    const input = w.find('.m-search')
    expect(input.exists()).toBe(true)
    expect(input.attributes('disabled')).toBeDefined()
    expect(input.attributes('placeholder')).toBe('此頁面不支援搜尋')
  })

  it('可搜尋 tab：aria-label 維持「搜尋商品」', () => {
    const w = mountShell() // 預設 特價 tab
    expect(w.find('.m-search').attributes('aria-label')).toBe('搜尋商品')
  })

  it('停用 tab：aria-label 不再誤導為「搜尋商品」', async () => {
    const w = mountShell()
    await w.findAll('.m-tab')[1].trigger('click') // 新品
    const label = w.find('.m-search').attributes('aria-label')
    expect(label).not.toBe('搜尋商品')
    expect(label).toMatch(/不支援/)
  })
})

// #130：兩測均量 特價 tab 卡片隨 query 收縮——檔期 gap 日：OPEN 檔期無品，
// data-freshness 前提不成立（收縮斷言空轉）。
describe.skipIf(!HAS_LIVE_DEFAULT_PERIOD)('MobileApp 頂欄搜尋 — 特價 tab shell 整合（#101 must-fix：prop 接線回歸防護）', () => {
  // 防護 MobileApp.vue 的 :tabs="filteredMvm" 接線：若被誤改回 :tabs="mvm.tabs"，
  // 特價 tab 的搜尋會靜默失效（卡片清單不收縮）——這頁測試會紅。
  const mountShell = () => mount(MobileApp) // 預設 active = 特價 tab

  it('特價 tab：type「鑽石」→ MVM 卡片清單隨 query 收縮', async () => {
    const w = mountShell()
    const input = w.find('.m-search')
    expect(input.exists()).toBe(true)
    const before = w.findAll('.m-card-name').length
    // 資料新鮮度護欄：預設檔期得有用例可渲染，否則「收縮」斷言無意義
    expect(before).toBeGreaterThan(0)
    await input.setValue('鑽石')
    // filteredMvm 接線 → 卡片隨 query 縮；mvm.tabs 接線 → 原地不動（紅）
    expect(w.findAll('.m-card-name').length).not.toBe(before)
  })

  it('特價 tab：清空關鍵字 → 卡片清單還原（不過濾）', async () => {
    const w = mountShell()
    const input = w.find('.m-search')
    const before = w.findAll('.m-card-name').length
    await input.setValue('鑽石')
    expect(w.findAll('.m-card-name').length).not.toBe(before)
    await input.setValue('')
    expect(w.findAll('.m-card-name').length).toBe(before)
  })
})

describe('#100 特價 tab 計數-清單一致性（計數＝可渲染筆數，與清單同源）', () => {
  const REF100 = new Date(2026, 10, 20) // pin "today" so the 檔期 is OPEN and deterministic
  const titleCount = (w) => {
    const m = w.find('[data-mvm-section-title]').text().match(/^(\d+) 筆/)
    return m ? parseInt(m[1], 10) : null
  }
  const OPEN_TAB = (o = {}) => ({
    tab_id: 't100',
    label: '測試檔期',
    period: '2026-12-01 ~ 12/31',
    ...o,
  })

  it('component: n_products=40 but products=[] -> the title reads 0 筆 + the empty list (never 40)', () => {
    // The exact #100 contradiction: the baked file carries n_products=40 with products=[].
    const w = mount(MvmMobileCatalog, {
      props: { tabs: [OPEN_TAB({ n_products: 40, products: [] })], priceTypes: {}, refDate: REF100 },
    })
    expect(titleCount(w)).toBe(0)
    expect(w.findAll('.m-card')).toHaveLength(0)
    expect(w.find('.mvm-empty').text()).toBe('本檔期尚無可顯示品項')
  })

  it('component: search shrinks the list -> the title count follows the filtered products', () => {
    const tabs = [
      OPEN_TAB({
        n_products: 40,
        products: [P({ sku: 1, name: '統一發票護貝膜' }), P({ sku: 2, name: 'COSTCO 堅果' }), P({ sku: 3, name: '沐浴乳' })],
      }),
    ]
    const w = mount(MvmMobileCatalog, {
      props: { tabs: filterMvmTabs(tabs, '護貝'), priceTypes: {}, refDate: REF100, searchQuery: '護貝' },
    })
    expect(titleCount(w)).toBe(1)
    expect(w.findAll('.m-card')).toHaveLength(1)
  })

  // #130：mount 真實 catalog（無 refDate）——檔期 gap 日：OPEN 檔期無品，
  // data-freshness 前提不成立（前兩測自帶 fixture，不受影響）。
  it.skipIf(!HAS_LIVE_DEFAULT_PERIOD)('MobileApp integration: the title count always equals the rendered card count (before and after search)', async () => {
    const w = mount(MobileApp) // default active = 特價 tab
    // Data-freshness guard: the default 檔期 must have renderable items, else the invariant is vacuous.
    expect(w.findAll('.m-card').length).toBeGreaterThan(0)
    expect(titleCount(w)).toBe(w.findAll('.m-card').length)
    await w.find('.m-search').setValue('鑽石')
    expect(titleCount(w)).toBe(w.findAll('.m-card').length)
  })
})

describe('搜尋零命中空狀態文案 (#113)', () => {
  // 搜尋無結果時，空狀態語意 must 指向搜尋而非模式／檔期：
  // searchQuery 非空且 0 命中 →「沒有符合搜尋的品項」；searchQuery 為空 → 原文案。
  const NO_MATCH = '不可能存在的品名xyz'

  it('CatalogMobile：searchQuery 非空＋0 命中 →「沒有符合搜尋的品項」', () => {
    const w = mount(CatalogMobile, { props: { catalog: [], searchQuery: NO_MATCH } })
    expect(w.find('.cat-empty').text()).toBe('沒有符合搜尋的品項')
  })

  it('CatalogMobile：searchQuery 為空 → 維持「本模式尚無可顯示品項」', () => {
    const w = mount(CatalogMobile, { props: { catalog: [], searchQuery: '' } })
    expect(w.find('.cat-empty').text()).toBe('本模式尚無可顯示品項')
  })

  it('MvmMobileCatalog：searchQuery 非空＋0 命中 →「沒有符合搜尋的品項」', () => {
    // 經 filterMvmTabs 保留檔期骨架、products 全空 — 即搜尋零命中的真實輸入形
    const tabs = filterMvmTabs(loadMvmCatalog().tabs, NO_MATCH)
    const w = mount(MvmMobileCatalog, {
      props: { tabs, searchQuery: NO_MATCH, refDate: new Date(2026, 10, 20) },
    })
    expect(w.find('.mvm-empty').text()).toBe('沒有符合搜尋的品項')
  })

  it('MvmMobileCatalog：searchQuery 為空 → 維持「本檔期尚無可顯示品項」', () => {
    const tabs = filterMvmTabs(loadMvmCatalog().tabs, NO_MATCH)
    const w = mount(MvmMobileCatalog, {
      props: { tabs, searchQuery: '', refDate: new Date(2026, 10, 20) },
    })
    expect(w.find('.mvm-empty').text()).toBe('本檔期尚無可顯示品項')
  })

  it('MobileApp 接線：全部 tab 零命中 → shell 層顯示搜尋文案（prop 傳遞回歸防護）', async () => {
    const w = mount(MobileApp)
    await w.findAll('.m-tab')[3].trigger('click') // 全部 tab
    await w.find('[data-seg="online"]').trigger('click') // 線上 mode = 全庫，避免 mode 遮蔽
    const input = w.find('.m-search')
    await input.setValue(NO_MATCH)
    expect(w.find('.cat-empty').exists()).toBe(true)
    expect(w.find('.cat-empty').text()).toBe('沒有符合搜尋的品項')
  })

  it('CatalogMobile：搜尋有命中但全屬線上專屬＋mode=賣場 → 不誤報搜尋零命中（MF-1）', () => {
    // MF-1 回歸防護：catalog prop 已是 filterCatalog(catalog, query) 產物
    // （搜尋「柯達」有命中）；mode=賣場 預設隱藏網路專屬 → modeProducts 空，
    // 但空狀態 must NOT 歸咎搜尋。舊判據 !modeProducts.length 會誤報
    // 「沒有符合搜尋的品項」；新判據 !catalog.length 走 mode 遮蔽分支。
    const w = mount(CatalogMobile, {
      props: { catalog: [{ name: '柯達xx', online_only: true }], searchQuery: '柯達' },
    })
    expect(w.find('.cat-empty').text()).not.toBe('沒有符合搜尋的品項')
    // #114：命中全被賣場模式遮蔽時改給明確提示，不再顯示誤導性的
    // 「本模式尚無可顯示品項」（使用者以為搜尋無結果）。
    expect(w.find('.cat-empty').text()).toBe(
      '1 筆符合搜尋的品項僅限線上，切到『線上』查看',
    )
  })

  it('MobileApp 接線：特價 tab 零命中 → MVM 空狀態顯示搜尋文案（:search-query 接線回歸防護，MF-2）', async () => {
    // MF-2 回歸防護：拔掉 MobileApp.vue 對 MvmMobileCatalog 的 :search-query
    // binding，Mvm 空狀態會靜默退回「本檔期尚無可顯示品項」、其餘測試全綠
    // ——這頁測試會紅。預設 active = 特價 tab，直接 setValue 無匹配 query。
    //
    // #131: MobileApp 不傳 ref-date → MvmMobileCatalog 用 live clock。在 gap 日
    // （所有 dated 檔期已過期、#131 removed 幽靈亦被 activePeriods 排除）首屏
    // 合法為 graceful empty「目前無進行中檔期・敬請期待」，per-檔期搜尋空狀態
    // 的前提（有一個 OPEN 檔期承載清單）不成立。釘時鐘到 bake 快照日
    // （2026-11-16，各 dated 檔期皆 OPEN），使本測試與 removed 標記落地與否、
    // 與執行日是否為 gap 日皆無關，恒定驗證 :search-query 接線。
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 10, 16, 12, 0, 0))
    try {
      const w = mount(MobileApp)
      const input = w.find('.m-search')
      expect(input.exists()).toBe(true)
      await input.setValue(NO_MATCH)
      expect(w.find('.mvm-empty').exists()).toBe(true)
      expect(w.find('.mvm-empty').text()).toBe('沒有符合搜尋的品項')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('mode 遮蔽提示 (#114)', () => {
  // 搜尋有命中但全被 mode=store 遮蔽（命中全 online_only）時給明確提示，
  // 不自動切 mode、不更動預設 mode；無遮蔽時行為不變。
  it('遮蔽情境：searchQuery 非空＋命中全 online_only → 顯示提示（N＝catalog.length）', () => {
    const w = mount(CatalogMobile, {
      props: {
        catalog: [
          { name: '柯達底片', online_only: true },
          { name: '柯達底片 II', online_only: true },
        ],
        searchQuery: '柯達',
      },
    })
    expect(w.find('.cat-empty').text()).toBe(
      '2 筆符合搜尋的品項僅限線上，切到『線上』查看',
    )
    // 不自動切 mode：預設仍是 store（data-mode 未變）
    expect(w.find('main.cat-list').attributes('data-mode')).toBe('store')
  })

  it('遮蔽＋部分遮蔽：仍有賣場可購項目 → 不出現提示', () => {
    const w = mount(CatalogMobile, {
      props: {
        catalog: [
          { name: '柯達底片', online_only: true },
          { name: '柯達底片 II', online_only: false },
        ],
        searchQuery: '柯達',
      },
    })
    expect(w.find('.cat-empty').exists()).toBe(false)
    expect(w.text()).not.toMatch(/僅限線上/)
  })

  it('無遮蔽：searchQuery 為空＋catalog 全 online_only → 不出現提示', () => {
    const w = mount(CatalogMobile, {
      props: { catalog: [{ name: '柯達底片', online_only: true }], searchQuery: '' },
    })
    expect(w.find('.cat-empty').text()).toBe('本模式尚無可顯示品項')
  })

  it('MobileApp 接線：全部 tab＋賣場 mode＋線上專屬命中 → shell 層顯示提示', async () => {
    const w = mount(MobileApp)
    await w.findAll('.m-tab')[3].trigger('click') // 全部 tab
    // 預設 mode=store；真實 catalog.json 中「柯達」4 筆命中全 online_only
    // → 遮蔽情境確定發生（資料若變動，此斷言會紅，提醒重驗）。
    await w.find('.m-search').setValue('柯達')
    expect(w.find('.cat-empty').text()).toBe(
      '4 筆符合搜尋的品項僅限線上，切到『線上』查看',
    )
  })
})

describe('MobileApp 頂欄搜尋 — 切 tab 重置決策 (#116)', () => {
  // 決策（issue #116）：切到不可搜尋 tab → 清空 searchQuery（placeholder 提示
  // 恢復、input 不殘留舊字）；搜尋 tab（全部／特價）間切換 → 保留 query。
  const mountShell = () => mount(MobileApp) // 預設 特價 tab

  it('特價→新品（不可搜尋）：searchQuery 清空、placeholder 提示恢復', async () => {
    const w = mountShell()
    const input = w.find('.m-search')
    await input.setValue('鑽石')
    expect(input.element.value).toBe('鑽石')
    await w.findAll('.m-tab')[1].trigger('click') // 新品
    const after = w.find('.m-search')
    expect(after.element.value).toBe('')
    expect(after.attributes('placeholder')).toBe('此頁面不支援搜尋')
  })

  it('全部→我的（不可搜尋）：searchQuery 清空', async () => {
    const w = mountShell()
    await w.findAll('.m-tab')[3].trigger('click') // 全部
    await w.find('.m-search').setValue('沐浴乳')
    await w.findAll('.m-tab')[4].trigger('click') // 我的
    expect(w.find('.m-search').element.value).toBe('')
  })

  it('特價→全部（搜尋 tab 間）：searchQuery 保留', async () => {
    const w = mountShell()
    await w.find('.m-search').setValue('鑽石')
    await w.findAll('.m-tab')[3].trigger('click') // 全部
    expect(w.find('.m-search').element.value).toBe('鑽石')
  })

  it('全部→特價（搜尋 tab 間）：searchQuery 保留', async () => {
    const w = mountShell()
    await w.findAll('.m-tab')[3].trigger('click') // 全部
    await w.find('.m-search').setValue('沐浴乳')
    await w.findAll('.m-tab')[0].trigger('click') // 特價
    expect(w.find('.m-search').element.value).toBe('沐浴乳')
  })

  // #130：取 特價 卡片名稱＋點進 detail——檔期 gap 日：OPEN 檔期無品，
  // data-freshness 前提不成立。
  it.skipIf(!HAS_LIVE_DEFAULT_PERIOD)('進出 detail 頁：searchQuery 不被清空（detail 非 tab）', async () => {
    const w = mountShell()
    // 資料無關寫法：取第一張卡片名稱的子字串當 query，確保過濾後仍有卡可點
    const kw = w.find('.m-card-name').text().slice(0, 2)
    await w.find('.m-search').setValue(kw)
    await w.find('.m-card').trigger('click') // 進 detail
    expect(w.find('.m-search').attributes('disabled')).toBeDefined()
    await w.find('.detail-back').trigger('click') // 回 特價
    expect(w.find('.m-search').element.value).toBe(kw)
  })
})

describe('resolveMvmJump — 搜尋零命中自動跳檔期 (#115)', () => {
  const tabs = () => [
    { tab_id: 'a', label: '檔期A', products: [P({ sku: 1, name: '統一發票護貝膜' })] },
    { tab_id: 'b', label: '檔期B', products: [P({ sku: 2, name: '沐浴乳' })] },
    { tab_id: 'c', label: '檔期C', products: [] },
  ]
  it('目前檔期 0 命中且其他檔期有命中 → 首個有命中檔期的 tab_id（骨架順序）', () => {
    const filtered = filterMvmTabs(tabs(), '沐浴乳')
    expect(resolveMvmJump(filtered, 'a', '沐浴乳')).toBe('b')
  })
  it('跳轉目標依骨架順序，與原本選中者無關', () => {
    const filtered = filterMvmTabs(tabs(), '沐浴乳')
    // 即使選中的是空檔期 c，仍跳到首個有命中的 b
    expect(resolveMvmJump(filtered, 'c', '沐浴乳')).toBe('b')
  })
  it('目前檔期有命中 → null（不跳）', () => {
    const filtered = filterMvmTabs(tabs(), '護貝')
    expect(resolveMvmJump(filtered, 'a', '護貝')).toBeNull()
  })
  it('query 空白／僅空白 → null（行為不變）', () => {
    expect(resolveMvmJump(tabs(), 'a', '')).toBeNull()
    expect(resolveMvmJump(tabs(), 'a', '   ')).toBeNull()
  })
  it('所有檔期 0 命中 → null（行為不變）', () => {
    const filtered = filterMvmTabs(tabs(), '不可能存在的品名')
    expect(resolveMvmJump(filtered, 'a', '不可能存在的品名')).toBeNull()
  })
  it('骨架不被 mutate：輸入 tabs 呼叫後原樣', () => {
    const input = tabs()
    const snapshot = JSON.parse(JSON.stringify(input))
    const filtered = filterMvmTabs(input, '沐浴乳')
    resolveMvmJump(filtered, 'a', '沐浴乳')
    expect(input).toEqual(snapshot)
  })
  it('null-safe：null／非陣列 → null', () => {
    expect(resolveMvmJump(null, 'a', 'x')).toBeNull()
    expect(resolveMvmJump(undefined, 'a', 'x')).toBeNull()
  })
})

describe('MvmMobileCatalog 自動跳檔期接線 (#115 component)', () => {
  const raw = () => [
    { tab_id: 'a', label: '檔期A', products: [P({ sku: 1, name: '統一發票護貝膜' })] },
    { tab_id: 'b', label: '檔期B', products: [P({ sku: 2, name: '沐浴乳' })] },
  ]
  const REF = new Date(2026, 10, 20)

  it('搜尋使目前檔期 0 命中、其他檔期有命中 → active chip 自動跳至首個有命中檔期', async () => {
    const w = mount(MvmMobileCatalog, {
      props: { tabs: raw(), searchQuery: '', refDate: REF },
    })
    expect(w.find('.mvm-chip.is-active').attributes('data-tab-id')).toBe('a')
    await w.setProps({ tabs: filterMvmTabs(raw(), '沐浴乳'), searchQuery: '沐浴乳' })
    expect(w.find('.mvm-chip.is-active').attributes('data-tab-id')).toBe('b')
    // 骨架不被 mutate：兩個檔期 chip 仍完整渲染
    expect(w.findAll('.mvm-chip')).toHaveLength(2)
  })

  it('所有檔期 0 命中 → 不跳，行為不變（空狀態仍指向搜尋）', async () => {
    const w = mount(MvmMobileCatalog, {
      props: { tabs: raw(), searchQuery: '', refDate: REF },
    })
    await w.setProps({
      tabs: filterMvmTabs(raw(), '不可能存在的品名'),
      searchQuery: '不可能存在的品名',
    })
    expect(w.find('.mvm-chip.is-active').attributes('data-tab-id')).toBe('a')
    expect(w.find('.mvm-empty').text()).toBe('沒有符合搜尋的品項')
  })

  it('清空關鍵字 → 不跳（行為不變，停留目前選中檔期）', async () => {
    const w = mount(MvmMobileCatalog, {
      props: { tabs: raw(), searchQuery: '', refDate: REF },
    })
    await w.setProps({ tabs: filterMvmTabs(raw(), '沐浴乳'), searchQuery: '沐浴乳' })
    expect(w.find('.mvm-chip.is-active').attributes('data-tab-id')).toBe('b')
    await w.setProps({ tabs: filterMvmTabs(raw(), ''), searchQuery: '' })
    expect(w.find('.mvm-chip.is-active').attributes('data-tab-id')).toBe('b')
  })
})
