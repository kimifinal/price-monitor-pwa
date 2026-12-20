<script setup>
// CatalogMobile.vue — the 全部商品 全庫 view (#50), the "全部" tab of the mobile
// shell. A pure renderer over the baked 10,049-item catalog (lib/catalog.js):
//
//   • a 賣場/線上 sliding TOGGLE (the ONE place the app hides the 4,693 網路獨家
//     items — 'store' mode drops them, 'online' shows the whole 全庫).
//   • a count bar under the toggle (`countBarText`: store → "5,356 筆賣場可購 ·
//     4,693 項線上 專 屬已隱藏"; online → "10,049 筆全庫 · 含 4,693 項線上 專 屬").
//   • a round white 篩選 button (funnel line-icon, gate 30a — no emoji), same as
//     MvmMobileCatalog (a popover is a later build; it flips aria-pressed so the
//     a11y contract + gate 26 stay green).
//   • a paginated item list of warm cards: first 50, "顯示更多" loads 50 more.
//     No 檔期 chips — this is the 全庫, not a 檔期.
//
// Colours resolve ONLY through the warm token scope var(--m-*) — no raw hex
// (sloplint gate 48 / the CI css-token guard). Spacing on the shared 4px grid.
// Everything the view shows (the counts, the price line, the 折) is decided in
// lib/catalog.js so the template re-derives no number.
import { ref, computed } from 'vue'
import MobileIcon from './MobileIcon.vue'
import CatalogProductCard from './CatalogProductCard.vue'
import MobileFilterSheet from './MobileFilterSheet.vue'
import {
  filterByMode,
  catalogStats,
  countBarText,
  paginate,
  hasMore,
} from '../../lib/catalog.js'
import {
  applyCatalogFilters,
  countActiveCatalogFilters,
  defaultCatalogFilters,
} from '../../lib/catalog-filters.js'
import { formatTWD } from '../../lib/format.js'

const props = defineProps({
  // the baked 全庫 (loadCatalog()'s output), an array of catalog items
  catalog: { type: Array, default: () => [] },
  // #113: the active 頂欄搜尋 query — lets the empty state say「沒有符合搜尋的
  // 品項」when the query zeroed the list, instead of blaming the mode.
  searchQuery: { type: String, default: '' },
  // items per "顯示更多" page; 50 in production, overridable so a test can
  // exercise pagination with a tiny fixture
  pageSize: { type: Number, default: 50 },
})

const emit = defineEmits(['modechange', 'pagechange', 'filtertoggle', 'navigate'])

// The 賣場/線上 toggle state. 'store' (default) hides the 網路獨家 items; 'online'
// shows the whole 全庫.
const mode = ref('store')
// the current pagination page (0-indexed); "顯示更多" advances it.
const page = ref(0)
// #84 篩選 bottom sheet：draft 在 sheet 內編輯，按「套用」才 commit；重設清空。
const sheetOpen = ref(false)
const catDraft = ref(defaultCatalogFilters())
const catApplied = ref(defaultCatalogFilters())

// The whole 全庫's three counts (total / store / onlineOnly), single-sourced.
const stats = computed(() => catalogStats(props.catalog))
const totalCount = computed(() => stats.value.total)
const storeCount = computed(() => stats.value.store)

// #84：mode（賣場/線上）過濾先走 lib/catalog.js，sheet 條件再接 lib/catalog-filters.js。
const modeProducts = computed(() => filterByMode(props.catalog, mode.value))
const filteredProducts = computed(() => applyCatalogFilters(modeProducts.value, catApplied.value))
const hasProducts = computed(() => filteredProducts.value.length > 0)

// sheet 條件 groups＋預覽筆數＋badge（皆經 lib 純函數，組件只渲染）。
const catGroups = [
  {
    key: 'sort',
    label: '排序',
    type: 'chips',
    options: [
      // #105 預設排序（折扣深度降序）列第一顆：sheet 裡看得到、也切得回預設。
      { value: 'depth', label: '折扣深度' },
      { value: 'discount', label: '折扣深→淺' },
      { value: 'savings', label: '省最多' },
      { value: 'priceAsc', label: '價格低→高' },
      { value: 'priceDesc', label: '價格高→低' },
    ],
  },
  {
    key: 'priceBands',
    label: '價格區間',
    type: 'chips',
    multiple: true,
    options: [
      { value: 'lt500', label: '<$500' },
      { value: '500to2000', label: '$500-$2,000' },
      { value: '2000to10000', label: '$2,000-$10,000' },
      { value: 'gt10000', label: '>$10,000' },
    ],
  },
  {
    key: 'onlySale',
    label: '只顯示有特價',
    type: 'switch',
    hint: 'discount 大於 0 的品項',
  },
  {
    key: 'onlyInStock',
    label: '只顯示有庫存',
    type: 'switch',
    hint: 'stock 為 inStock 的品項',
  },
  {
    key: 'hideNoPrice',
    label: '隱藏無定價品項',
    type: 'switch',
    hint: 'price 為 null 的品項',
  },
]
const catPreview = computed(() => applyCatalogFilters(modeProducts.value, catDraft.value).length)
const catBadge = computed(() => countActiveCatalogFilters(catApplied.value))

// The "顯示更多" accumulation: show the first (page+1)*pageSize items, so each
// click reveals 50 MORE (the list grows rather than swapping a fixed window).
const visibleProducts = computed(() =>
  paginate(filteredProducts.value, 0, (page.value + 1) * props.pageSize),
)
const hasMoreProducts = computed(() => hasMore(filteredProducts.value, page.value, props.pageSize))

// #114：搜尋有命中但全被 mode=store 遮蔽（命中全 online_only）→ 空狀態
// 改給明確提示，指引切到『線上』；不自動切 mode、不更動預設 mode。
const modeHint = computed(() => {
  if (!props.searchQuery || !props.searchQuery.trim()) return ''
  if (!props.catalog.length || modeProducts.value.length) return ''
  return `${props.catalog.length} 筆符合搜尋的品項僅限線上，切到『線上』查看`
})

// The count-bar text the spec demands, for the active mode.
const countText = computed(() => countBarText(props.catalog, mode.value))

function selectMode(next) {
  const m = next === 'online' ? 'online' : 'store'
  if (mode.value === m) return
  mode.value = m
  page.value = 0 // switching mode restarts pagination from the top
  emit('modechange', m)
}

function loadMore() {
  page.value += 1
  emit('pagechange', page.value)
}

function openSheet() {
  catDraft.value = { ...catApplied.value, priceBands: [...catApplied.value.priceBands] }
  sheetOpen.value = true
  emit('filtertoggle', true)
}
function closeSheet() {
  sheetOpen.value = false
  emit('filtertoggle', false)
}
function toggleSheet() {
  if (sheetOpen.value) closeSheet()
  else openSheet()
}
function onDraft(next) {
  catDraft.value = next
}
function resetCat() {
  catDraft.value = defaultCatalogFilters()
}
function applyCat() {
  catApplied.value = { ...catDraft.value, priceBands: [...catDraft.value.priceBands] }
  page.value = 0 // 套用條件後，分頁從頭開始
  sheetOpen.value = false
  emit('filtertoggle', false)
}
</script>

<template>
  <section class="cat-m" data-cat-mobile>
    <!-- 賣場/線上 sliding toggle: the ONE place the 網路獨家 items hide. The
         active segment is 品牌紅; the inactive is warm-white. Each segment shows
         its set's count (賣場 → 5,356 store, 線上 → 10,049 total). -->
    <div class="cat-toggle" data-buyonline-toggle role="group" aria-label="賣場/線上切換">
      <button
        type="button"
        class="cat-seg"
        :class="{ 'is-active': mode === 'store' }"
        :aria-pressed="mode === 'store'"
        data-seg="store"
        @click="selectMode('store')"
      >
        賣場<span class="cat-count">{{ formatTWD(storeCount) }}</span>
      </button>
      <button
        type="button"
        class="cat-seg"
        :class="{ 'is-active': mode === 'online' }"
        :aria-pressed="mode === 'online'"
        data-seg="online"
        @click="selectMode('online')"
      >
        線上<span class="cat-count">{{ formatTWD(totalCount) }}</span>
      </button>
    </div>

    <!-- count bar + the round white 篩選 button -->
    <div class="cat-section">
      <p class="cat-count-bar" data-cat-count>{{ countText }}</p>
      <button
        type="button"
        class="cat-filter"
        :class="{ 'is-open': sheetOpen }"
        :aria-pressed="sheetOpen"
        aria-label="篩選"
        data-cat-filter
        @click="toggleSheet"
      >
        <MobileIcon name="funnel" />
        <span v-if="catBadge" class="cat-filter-badge">{{ catBadge }}</span>
      </button>
    </div>

    <!-- the active mode's paginated item list -->
    <main class="cat-list" :data-mode="mode" aria-label="全部商品目錄">
      <CatalogProductCard
        v-for="(product, i) in visibleProducts"
        :key="`${product && product.sku != null ? product.sku : 'p'}-${i}`"
        :product="product"
        :mode="mode"
        @navigate="(p) => emit('navigate', p)"
      />
      <!-- #113 MF-1: 搜尋零命中判據＝catalog（MobileApp 傳入者已是
           filterCatalog(query) 產物），不用 modeProducts——否則「搜尋有命中、
           但命中全屬線上專屬＋mode=賣場」會誤報搜尋零命中。
           #114: 該遮蔽情境改給明確提示（modeHint），指引切到『線上』。 -->
      <p v-if="!hasProducts" class="cat-empty">
        {{ modeHint || (searchQuery && !catalog.length ? '沒有符合搜尋的品項' : modeProducts.length ? '沒有符合條件的品項' : '本模式尚無可顯示品項') }}
      </p>
      <button
        v-if="hasMoreProducts"
        type="button"
        class="cat-more"
        data-cat-more
        @click="loadMore"
      >
        顯示更多
      </button>
    </main>

    <!-- #84 共用篩選 bottom sheet -->
    <MobileFilterSheet
      :open="sheetOpen"
      title="篩選全部商品"
      :groups="catGroups"
      :value="catDraft"
      :preview-count="catPreview"
      note="類別篩選未實作：catalog.json 無 cat 欄位，需 sku 對 tag 串接，留待後續。"
      @update:value="onDraft"
      @reset="resetCat"
      @apply="applyCat"
      @close="closeSheet"
    />
  </section>
</template>

<style scoped>
/* Warm token scope var(--m-*) only — no raw hex. Spacing on the shared 4px
 * grid (--sp-*), radius on the shared --radius-*. SCOPED so these never leak
 * onto the dark catalog (see MvmMobileCatalog.vue's note on the shared class
 * names). */
.cat-m {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  min-width: 0;
}

/* 賣場/線上 sliding toggle — a two-segment control on a warm-gray track. The
 * active segment slides to 品牌紅; the inactive stays warm-white. */
.cat-toggle {
  display: flex;
  gap: var(--sp-1);
  padding: var(--sp-1);
  background: var(--m-toggle-bg);
  border-radius: var(--radius-pill);
}
.cat-seg {
  flex: 1 1 0;
  min-height: 44px; /* gate 39b: a 44px touch target */
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-1);
  padding: var(--sp-2) var(--sp-3);
  border: none;
  border-radius: var(--radius-pill);
  background: var(--m-card);
  color: var(--m-ink-2);
  font-family: var(--font-sans);
  font-weight: 600;
  font-size: 0.9rem;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}
.cat-seg .cat-count {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 0.78rem;
  opacity: 0.85;
}
.cat-seg.is-active {
  background: var(--m-toggle-active);
  color: var(--m-brand-ink);
}
.cat-seg.is-active .cat-count {
  opacity: 1;
}
.cat-seg:active {
  transform: scale(0.98);
}
.cat-seg:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}

/* count bar + round white 篩選 button */
.cat-section {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.cat-count-bar {
  margin: 0;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--m-ink-2);
  font-variant-numeric: tabular-nums;
}
.cat-filter {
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
.cat-filter.is-open {
  color: var(--m-brand);
  border-color: var(--m-brand);
}
.cat-filter:active {
  transform: scale(0.96);
}
.cat-filter:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}
/* #84 啟用條件數 badge（漏斗按鈕右上角） */
.cat-filter-badge {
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

/* the paginated 全庫 list — one warm card per item */
.cat-list {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
}
.cat-empty {
  color: var(--m-muted);
  font-size: 0.85rem;
  padding: var(--sp-4);
  text-align: center;
}
.cat-more {
  align-self: center;
  min-height: 44px;
  padding: var(--sp-2) var(--sp-4);
  border: 1px solid var(--m-hairline);
  border-radius: var(--radius-pill);
  background: var(--m-card);
  color: var(--m-ink-2);
  font-family: var(--font-sans);
  font-weight: 600;
  font-size: 0.85rem;
  cursor: pointer;
  box-shadow: 0 1px 2px var(--m-shadow);
  transition: background 0.15s, color 0.15s;
}
.cat-more:hover {
  color: var(--m-brand);
  border-color: var(--m-brand);
}
.cat-more:active {
  transform: scale(0.98);
}
.cat-more:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}
</style>
