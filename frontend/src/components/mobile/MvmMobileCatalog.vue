<script setup>
// MvmMobileCatalog.vue — the 暖色 MVM 檔期 view (案 B / #49), the "特價" tab of
// the mobile shell. A pure renderer over the baked 6-檔期 snapshot (lib/mvm.js):
//
//   • OPEN 檔期 chips on a horizontal SLIDER (an 已過期 檔期 is absent — see
//     activePeriods; no 賣場/線上 toggle here — this is the 檔期 view).
//   • a section title in the EXACT spec form `N 筆 · 檔期名 · 到 MM/DD · 剩 K 天`
//     (from sectionHeader — count/到期日/剩 K 天 all deciderd in lib/mvm.js).
//   • a round white 篩選 button (funnel line-icon, gate 30a — no emoji).
//   • the ACTIVE 檔期's FULL item list (no fold/trim) of warm product cards.
//
// Colours resolve ONLY through the warm token scope var(--m-*) — no raw hex
// (sloplint gate 48 / the CI css-token guard). Spacing on the shared 4px grid.
// refDate is injectable so a test pins "today" for 剩 K 天 / the 已過期 filter;
// the UI passes none and gets the live clock.
import { ref, computed, watch } from 'vue'
import MobileIcon from './MobileIcon.vue'
import MvmMobileProductCard from './MvmMobileProductCard.vue'
import MobileFilterSheet from './MobileFilterSheet.vue'
import {
  periodShort,
  defaultActiveTab,
  sectionHeader,
  activePeriods,
  activeHeroCampaigns,
  categoriesOf,
} from '../../lib/mvm.js'
import {
  applyDealFilters,
  countActiveDealFilters,
  defaultDealFilters,
} from '../../lib/deal-filters.js'
import { resolveMvmJump } from '../../lib/search.js'

const props = defineProps({
  tabs: { type: Array, default: () => [] },
  // #137: hero 活動（耶誕/跨年…）— 與 MVM 檔期並列同一 chip 列；不傳 →
  // 行為與 #137 前完全相同。
  campaigns: { type: Array, default: () => [] },
  priceTypes: { type: Object, default: () => ({}) },
  initialTab: { type: String, default: '' },
  sourceDate: { type: String, default: '' },
  // #135: honest data state — 'live' (master 最新 bake) | 'loading'
  // (bootstrap 進行中，畫面上是 bundled 副本) | 'fallback' (離線 baked)。
  // 預設 'fallback'：不傳時行為與 #135 前完全相同（誠實：那就是 bundled）。
  dataState: { type: String, default: 'fallback' },
  refDate: { type: Date, default: null },
  // #113: the active 頂欄搜尋 query — the empty state points at the search
  // (「沒有符合搜尋的品項」) when the query zeroed every 檔期's products.
  searchQuery: { type: String, default: '' },
})

const emit = defineEmits(['navigate'])

// "today" for the 剩 K 天 / 已過期 math: a test injects a refDate; the UI passes
// none and gets the live clock. Shared by the section header and the 已過期 filter.
const refForHeader = () => (props.refDate instanceof Date ? props.refDate : undefined)

// 切換檔期 renders ONLY periods that are still open. activePeriods drops an
// 已過期 檔期 (its 結束日 < today); empty-but-future 檔期 stay — Kimi only asked
// to remove EXPIRED ones, not empty ones.
// #137: 並列 chip 列（Kimi 拍板）——MVM open 檔期在前、有效 hero 活動在後
// （activeHeroCampaigns：過期/無期間/removed 排除）。hero 帶期間（後端資格
// 規則保證），無期間幽靈在此再擋一層（#131 教訓）。graceful empty（#131）
// 於此自動退為最後防線：MVM+hero 全空 → periods 空 → hasActive false。
const periods = computed(() => [
  ...activePeriods(props.tabs, refForHeader()),
  ...activeHeroCampaigns(props.campaigns, refForHeader()),
])
const hasActive = computed(() => periods.value.length > 0)

// The user's selection (a chip click) / the auto default — first 檔期 with
// products, so the first screen is never an empty grid. NOTE: defaultActiveTab
// scans ALL tabs, so it can name an 已過期 檔期; the resolution below NEVER
// renders a removed chip — it falls back to the first OPEN period the moment a
// selection has expired.
// #137: scan the MERGED list (MVM 在前、hero 在後)——#12 優先序（有效檔期 >
// hero）由掃描順序自然導出；campaigns 空時與舊行為相同。
const selectedTab = ref(
  defaultActiveTab([...props.tabs, ...props.campaigns], props.initialTab),
)
const activeTab = computed(() => {
  const list = periods.value
  if (!list.length) return {} // every 檔期 已結束 -> the graceful empty state
  const sel = list.find((t) => t && t.tab_id === selectedTab.value)
  if (sel) return sel // selection still open -> open it
  const withProducts = list.find((t) => t && Array.isArray(t.products) && t.products.length > 0)
  return withProducts || list[0] || {} // else the first OPEN 檔期 (with products first)
})
const activeTabId = computed(() => activeTab.value.tab_id || '')
const activeTabObj = computed(() => activeTab.value)

// The active 檔期's FULL item list — no fold/trim — so the whole 檔期 shows.
const products = computed(() =>
  Array.isArray(activeTabObj.value.products) ? activeTabObj.value.products : [],
)
const hasProducts = computed(() => products.value.length > 0)

// The chip's lower line is the full "MM/DD ~ MM/DD" range (Kimi 2026-11-22);
// a date-less 檔期 ("黑色購物週" / "網購星期一") reads "敬請期待", not blank.
// Both go through periodShort (lib/mvm.js) so the display is single-sourced.
const chipRange = (tab) => periodShort(tab)
const isActive = (t) => t && t.tab_id === activeTabId.value

// #84 篩選 bottom sheet：漏斗按鈕開啟 sheet，aria-pressed 綁 sheet 開啟狀態
// （a11y contract + gate 26 維持 green）。draft 在 sheet 內編輯，按「套用」才
// commit 到 dealApplied；「重設」只清 draft。所有篩選計算走 lib/deal-filters.js。
const sheetOpen = ref(false)
const dealDraft = ref(defaultDealFilters())
const dealApplied = ref(defaultDealFilters())

// sheet 內的條件 groups：類別從目前檔期的資料推導；其餘為固定選項。
const dealGroups = computed(() => [
  {
    key: 'cats',
    label: '類別',
    type: 'chips',
    multiple: true,
    options: categoriesOf(products.value).map((c) => ({ value: c, label: c })),
  },
  {
    key: 'bands',
    label: '折扣力度',
    type: 'chips',
    multiple: true,
    options: [
      { value: 'ge8', label: '≥8折' },
      { value: '7to8', label: '7-8折' },
      { value: 'lt7', label: '<7折' },
      { value: 'none', label: '未標折扣' },
    ],
  },
  {
    key: 'sort',
    label: '排序',
    type: 'chips',
    options: [
      { value: 'discount', label: '折扣深→淺' },
      { value: 'savings', label: '省最多' },
      { value: 'days', label: '剩餘天數少→多' },
    ],
  },
  {
    key: 'channels',
    label: '通路',
    type: 'chips',
    multiple: true,
    options: [
      { value: 'online', label: '網路獨家' },
      { value: 'store', label: '賣場限定' },
      { value: 'diff', label: '線上有差異' },
    ],
  },
])

// 預覽筆數與實際渲染清單都經 lib 純函數，組件只渲染、不重算數字。
const dealPreview = computed(() => applyDealFilters(products.value, dealDraft.value).length)
const visibleProducts = computed(() => applyDealFilters(products.value, dealApplied.value))
const dealBadge = computed(() => countActiveDealFilters(dealApplied.value))

// The section title the spec demands: N 筆 · 檔期名 · 到 MM/DD · 剩 K 天.
// #127: the count is single-sourced with the rendered list — visibleProducts
// (deal-filtered) — so the title can never contradict a shrunken list after a
// 篩選 sheet 套用. No filter applied → visibleProducts IS the 檔期's full list,
// so the unfiltered count (檔期可渲染筆數) is unchanged.
const header = computed(() =>
  sectionHeader({ ...activeTabObj.value, products: visibleProducts.value }, refForHeader()),
)

const cloneDeal = (f) => ({
  cats: [...f.cats],
  bands: [...f.bands],
  channels: [...f.channels],
  sort: f.sort || '',
})

function openSheet() {
  dealDraft.value = cloneDeal(dealApplied.value)
  sheetOpen.value = true
}
function closeSheet() {
  sheetOpen.value = false
}
function toggleSheet() {
  if (sheetOpen.value) closeSheet()
  else openSheet()
}
function onDraft(next) {
  dealDraft.value = next
}
function resetDeal() {
  dealDraft.value = defaultDealFilters()
}
function applyDeal() {
  dealApplied.value = cloneDeal(dealDraft.value)
  sheetOpen.value = false
}

function selectTab(t) {
  if (!t || !t.tab_id) return
  selectedTab.value = t.tab_id
  sheetOpen.value = false
}

// #115：搜尋後自動跳檔期——目前檔期 0 命中且其他檔期有命中時，跳到首個
// 有命中的檔期（骨架順序）。只改 selectedTab 選中狀態、不觸碰 tabs 骨架
// 資料；query 空白或所有檔期皆 0 命中時 resolveMvmJump 回 null → 不跳。
// #137：跳轉範圍含 hero 活動（merged 骨架順序＝MVM 在前、hero 在後）。
watch([() => props.searchQuery, () => props.tabs, () => props.campaigns], () => {
  const target = resolveMvmJump(
    [...props.tabs, ...props.campaigns],
    activeTabId.value,
    props.searchQuery,
  )
  if (target && target !== activeTabId.value) selectedTab.value = target
})

// #135: footer 的來源標籤必須反映「實際載入的是什麼」——live 成功時不能再說
// 「離線 baked」；loading 時明示「更新中」；fallback（含未傳 prop）維持原文案。
// 與 MvmCatalog（desktop）的 footerText 同款語意、mobile 的「·」分隔風格。
const footText = computed(() => {
  if (props.dataState === 'live') {
    return `圖片欄待補 · 資料於 ${props.sourceDate} 抓取，master 最新。`
  }
  if (props.dataState === 'loading') {
    return `圖片欄待補 · 資料於 ${props.sourceDate} 抓取，離線副本 · 更新中…`
  }
  return `圖片欄待補 · 資料於 ${props.sourceDate} 抓取，離線 baked。`
})
</script>

<template>
  <section class="mvm-m" data-mvm-mobile>
    <template v-if="hasActive">
      <div class="mvm-switch">切換檔期</div>

      <!-- OPEN 檔期 chips on a horizontal SLIDER; an 已過期 檔期 is absent (see
           activePeriods). No 賣場/線上 toggle by design. -->
      <nav class="mvm-chips" aria-label="切換檔期">
        <button
          v-for="tab in periods"
          :key="tab.tab_id"
          :data-tab-id="tab.tab_id"
          type="button"
          class="mvm-chip"
          :class="{ 'is-active': isActive(tab), 'is-empty': !(tab && tab.products && tab.products.length) }"
          :aria-pressed="isActive(tab)"
          :aria-label="`檔期 ${tab && tab.label ? tab.label : 'N/A'}，${chipRange(tab)}`"
          @click="selectTab(tab)"
        >
          <span class="mvm-chip-label">{{ tab && tab.label ? tab.label : 'N/A' }}</span>
          <span class="mvm-chip-end">{{ chipRange(tab) }}</span>
        </button>
      </nav>

      <!-- section title in the spec form + the round white 篩選 button -->
      <div class="mvm-section">
        <p class="mvm-title" data-mvm-section-title>{{ header.text }}</p>
        <button
          type="button"
          class="mvm-filter"
          :class="{ 'is-open': sheetOpen }"
          :aria-pressed="sheetOpen"
          aria-label="篩選"
          data-mvm-filter
          @click="toggleSheet"
        >
          <MobileIcon name="funnel" />
          <span v-if="dealBadge" class="mvm-filter-badge">{{ dealBadge }}</span>
        </button>
      </div>

      <!-- the active 檔期's item list（#84 起經篩選純函數） -->
      <main class="mvm-list" :data-active-tab="activeTabId" aria-label="品項目錄">
        <MvmMobileProductCard
          v-for="(product, i) in visibleProducts"
          :key="`${product && product.sku != null ? product.sku : 'p'}-${i}`"
          :product="product"
          :price-types="priceTypes"
          :tab-price-type="activeTabObj.price_type || ''"
          :end-date="header.range"
          @navigate="(p) => emit('navigate', p)"
        />
        <p v-if="!hasProducts" class="mvm-empty">{{ searchQuery ? '沒有符合搜尋的品項' : '本檔期尚無可顯示品項' }}</p>
        <p v-else-if="!visibleProducts.length" class="mvm-empty">沒有符合條件的品項</p>
      </main>

      <!-- #84 共用篩選 bottom sheet -->
      <MobileFilterSheet
        :open="sheetOpen"
        title="篩選特價"
        :groups="dealGroups"
        :value="dealDraft"
        :preview-count="dealPreview"
        note="同檔期內品項共用同一個檔期天數，「剩餘天數少→多」維持原序。"
        @update:value="onDraft"
        @reset="resetDeal"
        @apply="applyDeal"
        @close="closeSheet"
      />
    </template>

    <!-- #131 gap day（所有檔期已過期/官方撤頁、新檔期未公布的空窗）: Kimi 拍板的
         graceful empty 文案——「本檔期尚無可顯示品項」語意是『有選定檔期但沒貨』,
         不適用 gap 日;也不回退顯示過期價格。 -->
    <p v-else class="mvm-empty mvm-empty-all">目前無進行中檔期・敬請期待</p>

    <!-- #135: footer 的來源標籤必須反映「實際載入的是什麼」——live 成功時不能再
         說「離線 baked」；loading 時明示「更新中」；fallback（含未傳 prop）維持
         原文案。sourceDate 為空時整個 footer 不渲染（維持 v-if 語意）。 -->
    <p v-if="sourceDate" class="mvm-foot">{{ footText }}</p>
  </section>
</template>

<style scoped>
/* Warm token scope var(--m-*) only — no raw hex. Spacing on the shared 4px
 * grid (--sp-*), radius on the shared --radius-*.
 *
 * SCOPED on purpose (review of #49 2026-11-22, must-fix): the chip markup here
 * reuses the class names .mvm-chips / .mvm-chip, which the DARK MvmCatalog.vue
 * filter row also uses. With a global <style> both rule sets are equal-specificity
 * and the LATER (mobile) one won in the minified CSS, restyling the dark PWA's
 * its chips warm-cream + forcing its rows into a single nowrap scroll — a dark-
 * view regression + a fragile source-order dependency. `scoped` appends a
 * data-v-<hash> to every selector so these rules match ONLY this component's
 * nodes and can never leak onto the dark catalog, by any minifier ordering. */
/* Warm token scope var(--m-*) only — no raw hex. Spacing on the shared 4px
 * grid (--sp-*), radius on the shared --radius-*. */
.mvm-m {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  min-width: 0;
}
.mvm-switch {
  font-size: 0.8rem;
  color: var(--m-muted);
}
/* a horizontal SLIDER: 6+ tiles overflow a ~375px phone so it genuinely slides.
 * -webkit-overflow-scrolling is the iOS momentum hint; mandatory snap locks each
 * tile; a thin right-edge fade is the "there is more" cue (keyword colours only,
 * no raw hex, so the CI css-token guard stays clean). No emoji / illustration. */
.mvm-chips {
  display: flex;
  /* NOTE: the dark MvmCatalog.vue also defines a global `.mvm-chips{flex-wrap:wrap}`
   * for its tab bar; since the class name is shared it LEAKS onto the mobile row.
   * Restate nowrap here (later rule, equal specificity) to force the single-row
   * horizontal slider the design wants — a 5-tile row overflows a ~375 phone. */
  flex-wrap: nowrap;
  gap: var(--sp-2);
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
  scroll-snap-type: x mandatory;
  padding-bottom: var(--sp-2);
  -webkit-mask-image: linear-gradient(90deg, black 0, black calc(100% - 16px), transparent 100%);
  mask-image: linear-gradient(90deg, black 0, black calc(100% - 16px), transparent 100%);
}
.mvm-chip {
  /* a rounded-SQUARE tile on the slider (a control, not a card). Column layout so
   * the name sits ABOVE its date line. 64px tile floor (the 44px gate-39b floor
   * sits on the global min-height in style.css; restated here so it reads as a
   * square, not a thin pill); 104px wide so 6 tiles overflow a ~375px phone. */
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: var(--sp-1);
  flex: 0 0 auto;
  min-width: 104px;
  min-height: 64px;
  padding: var(--sp-2) var(--sp-3);
  background: var(--m-chip-bg);
  color: var(--m-chip-ink);
  border: 1px solid var(--m-hairline);
  border-radius: var(--radius-lg);
  cursor: pointer;
  white-space: nowrap;
  font-family: var(--font-sans);
  scroll-snap-align: start;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}
.mvm-chip-label {
  /* line 1: the 檔期 name (bold) */
  font-weight: 600;
  font-size: 0.88rem;
  line-height: 1.2;
}
.mvm-chip-end {
  /* line 2: the "到 MM/DD" date (smaller + muted); absent for a no-date 檔期 */
  font-size: 0.72rem;
  color: var(--m-muted);
  line-height: 1.2;
}
.mvm-chip:hover {
  border-color: var(--m-brand);
}
.mvm-chip.is-empty {
  opacity: 0.6;
}
.mvm-chip.is-active {
  background: var(--m-brand);
  border-color: var(--m-brand);
  color: var(--m-brand-ink);
}
.mvm-chip.is-active .mvm-chip-end {
  color: var(--m-brand-ink);
  opacity: 0.85;
}
.mvm-chip:active {
  transform: scale(0.98);
}
.mvm-chip:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}
.mvm-chip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* section title + round white filter button */
.mvm-section {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.mvm-title {
  margin: 0;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--m-ink-2);
  font-variant-numeric: tabular-nums;
}
.mvm-filter {
  /* the round white 篩選 button (funnel line-icon, no emoji — gate 30a). */
  position: relative; /* #84 badge 錨點 */
  flex: 0 0 auto;
  width: 44px;
  height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--m-card);
  color: var(--m-ink-2);
  border: 1px solid var(--m-hairline);
  border-radius: var(--radius-pill);
  cursor: pointer;
  padding: 0;
  box-shadow: 0 1px 2px var(--m-shadow);
  transition: background 0.15s, border-color 0.15s;
}
.mvm-filter.is-open {
  color: var(--m-brand);
  border-color: var(--m-brand);
}
.mvm-filter:active {
  transform: scale(0.96);
}
.mvm-filter:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}
.mvm-filter:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
/* #84 啟用條件數 badge（漏斗按鈕右上角） */
.mvm-filter-badge {
  position: absolute;
  top: -4px;
  right: -4px;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-pill);
  background: var(--m-brand);
  color: var(--m-brand-ink);
  font-size: 0.68rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

/* the FULL active-檔期 list — one warm card per item, no fold */
.mvm-list {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
}
.mvm-empty {
  color: var(--m-muted);
  font-size: 0.85rem;
  padding: var(--sp-4);
  text-align: center;
}
.mvm-foot {
  margin: var(--sp-4) 0 0;
  color: var(--m-muted);
  font-size: 0.72rem;
  border-top: 1px solid var(--m-hairline);
  padding-top: var(--sp-3);
}
</style>
