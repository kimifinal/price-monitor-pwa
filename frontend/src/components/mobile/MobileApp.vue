<script setup>
// MobileApp.vue — the 暖色 e-commerce mobile app shell (案 B / #49), 品牌「好市多雷達」.
//
// A full-viewport warm shell with a 5-tab 底部導航: 首頁 / 特價 / 追蹤 / 全部 / 我的.
// The 特價 tab renders the warm MVM 檔期 view (MvmMobileCatalog — this pass's
// deliverable); 首頁 / 追蹤 / 全部 / 我的 are honest placeholders for a later
// pass (案 B ships the 特價 view). 特價 opens by default so the shipped view is
// on screen. Colours resolve only through the warm token scope var(--m-*)
// (declared on .mobile-app in style.css) — no raw hex (sloplint gate 48 / the CI
// css-token guard). Icons are MobileIcon line-icons (gate 30a/33: no emoji).
import { ref, computed, watch } from 'vue'
import MobileIcon from './MobileIcon.vue'
import MvmMobileCatalog from './MvmMobileCatalog.vue'
import NewArrivalsMobile from './NewArrivalsMobile.vue'
import WatchMobile from './WatchMobile.vue'
import CatalogMobile from './CatalogMobile.vue'
import MeMobile from './MeMobile.vue'
import ProductDetail from './ProductDetail.vue'
import NotifySheet from './NotifySheet.vue'
import { loadMvmCatalog } from '../../lib/mvm.js'
import { loadCatalog } from '../../lib/catalog.js'
// #135: honest data state（live/loading/fallback）給 MvmMobileCatalog 的 footer。
// bootstrap 由 App.vue 的 onMounted 觸發（MobileApp 在 production 永遠 mount
// 在 App 內）；standalone mount（unit tests）不觸發 → slots 留 null → bundled。
import { mvmDataState } from '../../lib/live-data.js'
// #101: 頂欄搜尋 — 品名模糊比對的純過濾函數（全部／特價 tab 共用）。
import { filterCatalog, filterMvmTabs } from '../../lib/search.js'
// #82: reactive watch count for the 追蹤 tab badge (the store is the SSOT).
import { count as watchCount, list as watchList } from '../../lib/watchlist-store.js'
// #94: 通知中心 — event derivation (pure) + the read-state persistence.
import {
  deriveNotifications,
  getReadSet,
  markRead,
  markAllRead,
} from '../../lib/notify.js'
// #55 特價紀錄: the sku's costco-history record for the detail's 賣場 row.
// #56 線上序列: the MVM online series for the detail's 線上 row (null when the
// sku has no 檔期 → the row keeps its "待補" placeholder, never a faked curve).
import { recordBySku, onlineRecordBySku } from '../../lib/history.js'

// #68 B7: the shell itself never flips `mobile` — App.vue owns that ref. The
// in-flow 退回桌面版 capsule asks the parent to unmount the shell.
const emit = defineEmits(['exit'])

// 5-tab 底部導航. 特價 = the MVM 檔期 view; 全部 = the 全庫 catalog view; the
// rest are placeholders.
// #48: 分頁對調 — 移除 'home'（其「全部商品」語意已折入 'all'），在 'deal' 後
// 插入 'new'（新品，探索導向）。順序：特價 / 新品 / 追蹤 / 全部 / 我的。
const TABS = [
  { key: 'deal', label: '特價', icon: 'tag' },
  { key: 'new', label: '新品', icon: 'spark' },
  { key: 'watch', label: '追蹤', icon: 'heart' },
  { key: 'all', label: '全部', icon: 'grid' },
  { key: 'me', label: '我的', icon: 'user' },
]
const active = ref('deal')
// The product currently displayed in the detail view (#53).
const selectedProduct = ref(null)
// #55 特價紀錄: the sku's costco-history record for the detail's 賣場 row. null
// when offline or the sku has no history → the 賣場 row reads "尚無歷史".
const selectedHistory = ref(null)
// #56 線上序列: the sku's MVM online series for the detail's 線上 row. null when
// the sku has no 檔期 → the 線上 row keeps its "待補" placeholder.
const selectedOnline = ref(null)
// Where to return when clicking "完成" back in the detail view (default 'deal').
const previousTab = ref('deal')

// Offline-baked MVM 檔期 catalog (lib/mvm.js), rendered by the 特價 tab.
// #135: computed 包 loadMvmCatalog() — 讀 live-data slot 建立 reactive tracking，
// App.vue 的 bootstrap 填入 slot 後特價 tab 自動 swap 成 master 最新 bake。
const mvm = computed(() => loadMvmCatalog())

// Offline-baked 全庫 catalog (lib/catalog.js, 10,049 items), rendered by the
// 全部 tab (#50) — the 賣場/線上 sliding toggle + the whole catalog.
const catalog = loadCatalog()

// #101: 頂欄搜尋 — 品名模糊比對，涵蓋 全部／特價 tab。input 走 v-model，
// 兩個 list view 收 filtered computed（純函數在 lib/search.js）。
const searchQuery = ref('')
const filteredCatalog = computed(() => filterCatalog(catalog, searchQuery.value))
const filteredMvm = computed(() => filterMvmTabs(mvm.value.tabs, searchQuery.value))
// #137: hero 活動與檔期走同一支頂欄搜尋過濾（filterMvmTabs 對「骨架＋products」
// 形狀通用）——搜尋命中 hero 品項時 chip 列與清單維持一致。
const filteredCampaigns = computed(() =>
  filterMvmTabs(mvm.value.campaigns || [], searchQuery.value),
)

// #112: 只有 全部／特價 兩個 tab 的清單吃過濾；新品／追蹤／我的（與詳情頁）
// 的清單不過濾——搜索框在這些 view 停用＋placeholder 提示，避免「打字無
// 反應」impression（版面不隱藏，保持穩定）。
const SEARCHABLE_TABS = ['deal', 'all']
const searchEnabled = computed(() => SEARCHABLE_TABS.includes(active.value))
const searchPlaceholder = computed(() =>
  searchEnabled.value ? '搜尋商品或…' : '此頁面不支援搜尋',
)
// #119: aria-label 隨停用狀態變化——停用時不再顯示「搜尋商品」（對螢幕
// 報讀具誤導性），改為明示不支援的字樣；可搜尋 tab 維持原樣。
const searchAriaLabel = computed(() =>
  searchEnabled.value ? '搜尋商品' : '搜尋（此頁面不支援）',
)

// #116 決策：切到不可搜尋 tab → 清空 searchQuery（input 不再殘留舊字，
// placeholder 提示恢復）；搜尋 tab（全部／特價）間切換 → 保留 query。
// detail 頁非 tab：進出 detail 保留 query（回到來源 tab 搜尋結果仍在）。
watch(active, (key, prevKey) => {
  if (key === 'detail' || key === prevKey || SEARCHABLE_TABS.includes(key)) return
  searchQuery.value = ''
})

const activeTabObj = computed(() => TABS.find((t) => t.key === active.value) || TABS[0])
const activeLabel = computed(() => activeTabObj.value.label)
const currentIcon = computed(() => activeTabObj.value.icon)

function selectTab(key) {
  active.value = key
}

// Open the detail view for an item (#53). Remembers the origin tab so back() returns there.
function openDetail(product) {
  if (!product) return
  if (active.value !== 'detail') {
    previousTab.value = active.value
  }
  selectedProduct.value = product
  // #55: pull the sku's costco-history record for the 特價紀錄 賣場 row (null when
  // offline / no history → the row reads "尚無歷史", never a crash).
  selectedHistory.value = recordBySku(product.sku)
  // #56: the sku's MVM online series for the 線上 row (null when no 檔期 →
  // "待補" placeholder, never a faked curve).
  selectedOnline.value = onlineRecordBySku(product.sku)
  active.value = 'detail'
}

// Return from detail view to the previous browse tab.
function closeDetail() {
  active.value = previousTab.value || 'deal'
}

// #92: 詳情頁 heart／bell 的即見回饋 toast — 無聲切換曾被誤讀為「沒實作」；
// 加入追蹤的 toast 附「前往追蹤」動作直達追蹤頁。
const toast = ref(null)
let toastTimer = null
function showToast(msg, action) {
  toast.value = { msg, action: action || null }
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toast.value = null
    toastTimer = null
  }, 4000)
}
function toastGo() {
  toast.value = null
  if (toastTimer) {
    clearTimeout(toastTimer)
    toastTimer = null
  }
  selectTab('watch')
}
function onTrackToggle(nowTracked) {
  const name = selectedProduct.value?.name || ''
  if (nowTracked) showToast(`已將「${name}」加入追蹤`, '前往追蹤')
  else showToast('已取消追蹤')
}
function onNotify(on) {
  showToast(on ? '下次特價會提醒你' : '已關閉通知')
}

// ---- #94 通知中心 v1 -------------------------------------------------------
// The bell button opens the NotifySheet. Events are derived from the reactive
// watchlist + the baked history record (lib/notify.js is pure); the read set
// is layered on top here — the store owns persistence, the sheet owns pixels.
const notifyOpen = ref(false)
const readIds = ref(getReadSet())

// Derived events with the `unread` flag layered from the read set. The store's
// list() is reactive, so a watch/unwatch re-derives the events immediately.
const notifyEvents = computed(() =>
  deriveNotifications(watchList()).map((ev) => ({ ...ev, unread: !readIds.value.has(ev.id) })),
)
const unreadCount = computed(() => notifyEvents.value.filter((ev) => ev.unread).length)

function openNotify() {
  notifyOpen.value = true
}
function closeNotify() {
  notifyOpen.value = false
}
// 點列 → markRead（持久化）→ 開該 sku 詳情頁。sku 不在 catalog 時用
// { sku, name } 最小物件 — ProductDetail 對缺欄位是 graceful 的。
function onNotifyOpen(ev) {
  if (ev && ev.id) {
    markRead(ev.id)
    readIds.value = getReadSet()
  }
  notifyOpen.value = false
  if (!ev) return
  const found = catalog.find((p) => p && String(p.sku) === String(ev.sku))
  openDetail(found || { sku: ev.sku, name: ev.name })
}
// 全部標為已讀 — one storage write for every current event id.
function onMarkAllRead() {
  markAllRead(notifyEvents.value.map((ev) => ev.id))
  readIds.value = getReadSet()
}
// 空狀態的「前往追蹤」→ close + jump to the 追蹤 tab.
function onNotifyGoWatch() {
  notifyOpen.value = false
  selectTab('watch')
}
</script>

<template>
  <div class="mobile-app" data-mobile-app>
    <!-- top bar: brand + search + a few chrome buttons (the mockup's header) -->
    <header class="m-appbar">
      <div class="m-brand" aria-label="好市多雷達">
        <span class="m-brand-avatar" aria-hidden="true">
          <MobileIcon name="tag" :size="20" />
        </span>
        <span class="m-brand-name">好市多雷達</span>
      </div>
      <div class="m-appbar-mid">
        <!-- #132: search icon 收進 input 欄位內（絕對定位於輸入框左側） -->
        <div class="m-search-wrap">
          <MobileIcon name="search" :size="18" />
          <input
            v-model="searchQuery"
            class="m-search"
            type="search"
            inputmode="search"
            :aria-label="searchAriaLabel"
            :placeholder="searchPlaceholder"
            :disabled="!searchEnabled"
          />
        </div>
        <button
          type="button"
          class="m-appbar-btn m-appbar-bell"
          aria-label="通知"
          @click="openNotify"
        >
          <MobileIcon name="bell" :size="18" />
          <!-- #94: unread badge — 紅底白字圓角、99+ 封頂、0 則不渲染 -->
          <span
            v-if="unreadCount > 0"
            class="m-bell-badge"
            aria-hidden="true"
          >{{ unreadCount > 99 ? '99+' : unreadCount }}</span>
        </button>
        <button type="button" class="m-appbar-btn m-appbar-user" aria-label="我的">
          <MobileIcon name="user" :size="18" />
        </button>
      </div>
    </header>

    <main class="m-content">
      <!-- 商品詳情頁 (#53): active === 'detail' full overlay view -->
      <ProductDetail
        v-if="active === 'detail' && selectedProduct"
        :product="selectedProduct"
        :history-record="selectedHistory"
        :online-record="selectedOnline"
        @back="closeDetail"
        @toggle-track="onTrackToggle"
        @notify="onNotify"
      />
      <!-- 特價 tab: the warm MVM 檔期 view -->
      <MvmMobileCatalog
        v-else-if="active === 'deal'"
        :tabs="filteredMvm"
        :campaigns="filteredCampaigns"
        :price-types="mvm.priceTypes"
        :source-date="mvm.sourceDate"
        :data-state="mvmDataState"
        :search-query="searchQuery"
        @navigate="openDetail"
      />
      <!-- 新品 tab (#48): 探索導向的新品 list (period + category filters). -->
      <NewArrivalsMobile v-else-if="active === 'new'" />
      <!-- 全部 tab: the warm 全庫 catalog view (#50) — 賣場/線上 toggle + 10,049 items -->
      <CatalogMobile v-else-if="active === 'all'" :catalog="filteredCatalog" :search-query="searchQuery" @navigate="openDetail" />
      <!-- 追蹤 tab (#64): the watchlist view — per-sku cards + the 調整目標
           bottom sheet + the 取消追蹤/恢復 snackbar. 查看 opens the detail view. -->
      <WatchMobile v-else-if="active === 'watch'" @view="openDetail" />
      <!-- 我的 tab (#66): the profile view — 追蹤概覽 / 我的資料&隱私 / 關於. -->
      <MeMobile v-else-if="active === 'me'" />
      <!-- 兜底佔位（5 個 tab 全已實作，理論上不可達）-->
      <section
        v-else
        class="m-placeholder"
        :data-tab="active"
        :aria-label="activeLabel"
      >
        <div class="m-placeholder-ico"><MobileIcon :name="currentIcon" :size="32" /></div>
        <p class="m-placeholder-title">「{{ activeLabel }}」開發中</p>
        <p class="m-placeholder-sub">本功能為佔位，將陸續上線。</p>
      </section>

      <!-- #68 B7: 退回桌面版 as an in-flow capsule at the end of the list — was a
           fixed FAB floating over card content (incl. the Heart buttons). -->
      <button type="button" class="m-exit" @click="emit('exit')">退回桌面版</button>
    </main>

    <!-- 5-tab 底部導航 -->
    <nav class="m-tabbar" aria-label="主要導航">
      <button
        v-for="tab in TABS"
        :key="tab.key"
        type="button"
        class="m-tab"
        :class="{ 'is-active': active === tab.key }"
        :aria-current="active === tab.key ? 'page' : undefined"
        :aria-label="tab.label"
        @click="selectTab(tab.key)"
      >
        <MobileIcon :name="tab.icon" :size="22" />
        <span
          v-if="tab.key === 'watch' && watchCount > 0"
          class="m-tab-badge"
          aria-hidden="true"
        >{{ watchCount > 99 ? '99+' : watchCount }}</span>
        <span class="m-tab-label">{{ tab.label }}</span>
      </button>
    </nav>

    <!-- #92: 全局回饋 toast（追蹤／通知），fixed 於 tabbar 上方 -->
    <div v-if="toast" class="m-toast" role="status">
      <span class="m-toast-text">{{ toast.msg }}</span>
      <button v-if="toast.action" type="button" class="m-toast-action" @click="toastGo">
        {{ toast.action }}
      </button>
    </div>

    <!-- #94: 通知中心 sheet — 浮在 tabbar 上方，點 bell 開啟 -->
    <NotifySheet
      v-if="notifyOpen"
      :events="notifyEvents"
      @close="closeNotify"
      @open="onNotifyOpen"
      @mark-all="onMarkAllRead"
      @go-watch="onNotifyGoWatch"
    />
  </div>
</template>

<style>
/* Colours resolve ONLY through the warm token scope var(--m-*) — declared on
 * .mobile-app in style.css. Spacing on the shared 4px grid; radius shared. */
.mobile-app {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: flex;
  flex-direction: column;
  background: var(--m-bg);
  color: var(--m-ink);
  font-family: var(--font-sans);
}

/* top bar */
.m-appbar {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-3);
  background: var(--m-bg);
}
.m-brand {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  flex: 0 0 auto;
}
.m-brand-avatar {
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius);
  background: var(--m-warm);
  color: var(--m-brand-ink);
  flex: 0 0 auto;
}
.m-brand-name {
  font-weight: 700;
  font-size: 0.9rem;
  color: var(--m-ink);
  white-space: nowrap;
}
.m-appbar-mid {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex: 1 1 auto;
  min-width: 0;
}
/* #132: search icon 收進 input 欄位內 — wrap 承 flex 伸縮（原 input 的
   flex 語意），icon 絕對定位於輸入框左側、不吃點擊（pointer-events:none）。 */
.m-search-wrap {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
}
.m-search-wrap svg,
.m-search-wrap [class*='icon'] {
  position: absolute;
  left: var(--sp-3); /* 12px — mockup 的 icon 左距， rides --sp token SSOT */
  top: 50%;
  transform: translateY(-50%);
  pointer-events: none;
  color: var(--m-muted);
}
.m-search {
  flex: 1 1 auto;
  min-width: 0;
  padding: var(--sp-2) var(--sp-3) var(--sp-2) 36px;
  border: 1px solid var(--m-hairline);
  border-radius: var(--radius-pill);
  background: var(--m-card);
  color: var(--m-ink);
  font-size: 0.85rem;
  min-height: 44px;
}
.m-appbar-btn {
  flex: 0 0 auto;
  width: 44px;
  height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: var(--m-ink-2);
  cursor: pointer;
}
.m-appbar-user {
  border-radius: var(--radius-pill);
  background: var(--m-ink);
  color: var(--m-brand-ink);
}
/* #94: bell 按鈕是徽章的錨點（徽章絕對定位於右上） */
.m-appbar-bell {
  position: relative;
}
/* #94: 未讀徽章 — 紅底白字圓角、99+ 封頂（模板 v-if，0 則不渲染）；
   2px 邊框與 appbar 底色同色，徽章不黏圖示（同 #82 tab badge 語彙）。 */
.m-bell-badge {
  position: absolute;
  top: 4px;
  right: 4px;
  min-width: 16px;
  height: 16px;
  border-radius: var(--radius-pill);
  background: var(--m-brand);
  color: var(--m-brand-ink);
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  border: 2px solid var(--m-bg);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 3px;
  box-sizing: content-box;
  pointer-events: none;
}
.m-appbar-btn:active {
  filter: brightness(1.15);
}
.m-appbar-btn:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}
.m-search:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}
.m-search:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* #68 B7: in-flow shell-exit capsule, right-aligned at the end of the list.
   Token-only colours (gate 48); 44px tap target; focus ring + :active state
   (gates 26a/26b). */
.m-exit {
  display: block;
  width: max-content;
  margin: var(--sp-4) 0 0 auto;
  min-height: 44px;
  padding: var(--sp-2) var(--sp-4);
  border: 1px solid var(--m-hairline);
  border-radius: var(--radius-pill);
  background: var(--m-card);
  color: var(--m-ink-2);
  font-family: var(--font-sans);
  font-size: 0.82rem;
  cursor: pointer;
}
.m-exit:active {
  opacity: 0.7;
}
.m-exit:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}

/* content scroll region */
.m-content {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: var(--sp-3);
  padding-bottom: var(--sp-8);
}

/* placeholder for 首頁 / 追蹤 / 全部 / 我的 */
.m-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--sp-2);
  text-align: center;
  padding: var(--sp-8) var(--sp-4);
  min-height: 50%;
}
.m-placeholder-ico {
  width: 56px;
  height: 56px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-lg);
  background: var(--m-soft);
  color: var(--m-muted);
}
.m-placeholder-title {
  font-size: 1rem;
  font-weight: 600;
  color: var(--m-ink);
  margin: 0;
}
.m-placeholder-sub {
  font-size: 0.8rem;
  color: var(--m-muted);
  margin: 0;
}

/* 5-tab 底部導航 */
.m-tabbar {
  flex: 0 0 auto;
  display: flex;
  align-items: stretch;
  justify-content: space-around;
  background: var(--m-nav-bg);
  border-top: 1px solid var(--m-hairline);
  padding: var(--sp-2) var(--sp-1) calc(var(--sp-3) + env(safe-area-inset-bottom, 0px));
}
.m-tab {
  flex: 1 1 0;
  position: relative;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 56px;
  border: none;
  background: transparent;
  color: var(--m-muted);
  cursor: pointer;
  font-family: var(--font-sans);
  transition: color 0.15s;
}
/* #82: 追蹤 tab count badge — anchored to the icon's right edge; the 2px border
 * matches the nav background so the pill never looks glued to the icon. */
.m-tab-badge {
  position: absolute;
  top: -4px;
  left: 50%;
  transform: translateX(14px);
  min-width: 17px;
  height: 17px;
  border-radius: 999px;
  background: var(--m-brand);
  color: var(--m-brand-ink);
  font-size: 10px;
  font-weight: 700;
  border: 2px solid var(--m-nav-bg);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 4px;
  box-sizing: content-box;
}
.m-tab.is-active {
  color: var(--m-brand);
}
.m-tab-label {
  font-size: 0.68rem;
  line-height: 1.1;
}
.m-tab:active {
  transform: scale(0.96);
}
.m-tab:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}
/* #92: 回饋 toast — 鏡像 WatchMobile snackbar 的 token  vocabulary
   （--m-ink 底、--m-brand-ink 字、--radius、--m-shadow），z 高於 tabbar。 */
.m-toast {
  position: fixed;
  left: var(--sp-4);
  right: var(--sp-4);
  bottom: calc(var(--sp-8) + env(safe-area-inset-bottom, 0px));
  z-index: 80;
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-3) var(--sp-4);
  background: var(--m-ink);
  color: var(--m-brand-ink);
  border-radius: var(--radius);
  box-shadow: var(--m-shadow);
}
.m-toast-text {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 0.82rem;
  line-height: 1.5;
}
.m-toast-action {
  flex: none;
  border: none;
  background: transparent;
  color: var(--m-warm);
  font-size: 0.82rem;
  font-weight: 700;
  cursor: pointer;
  font-family: var(--font-sans);
  min-height: 32px;
}
.m-toast-action:focus-visible {
  outline: 2px solid var(--m-warm);
  outline-offset: 2px;
}
</style>
