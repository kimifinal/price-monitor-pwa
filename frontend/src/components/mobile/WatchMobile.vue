<script setup>
// WatchMobile.vue — the 追蹤 (Watch) tab's container (#64, mockup B).
//
// Renders the user's watchlist as a column of WatchCards + a section head
// ("N 筆 · 追蹤") + an add button, degrading to the empty state when the list is
// empty (point 5). It OWNS the two mutating flows the card emits:
//   • 調整目標 (Adjust Target) — a Bottom Sheet (reusing the price-target edit
//     pattern: a number field + 3 快捷 chips), persisted via the reactive store.
//   • 取消追蹤 (Untrack) — heart → 置中確認對話框（#83 修正 2，設計 SSOT 為
//     mockup）→ 確認後移除 + 「恢復」snackbar（10s 自動消失，可恢復）。
//
// Data is the OFFLINE watchlist held in the reactive store (lib/watchlist-store.js,
// localStorage-backed — the single source of truth, D1) enriched with each sku's
// baked costco-history record (history.js recordBySku) + verdict (lib/watch.js)
// — zero network, matching the app's offline-first contract.
//
// A `list` prop injects the raw watchlist (used by the test to control the data
// layer without a live localStorage); it seeds the reactive store. When absent the
// store seeds itself from localStorage (watchlist-store.js) and persists every
// add/remove/adjust mutation — the store is the single source of truth (D1).
// Colours resolve ONLY through the warm token scope var(--m-*) (declared on
// .mobile-app) / --sp-* / --radius* — no raw hex (sloplint gate 48). Icons are
// MobileIcon line-icons (gate 30a: no emoji).
import { ref, computed, nextTick } from 'vue'
import WatchCard from './WatchCard.vue'
import MobileIcon from './MobileIcon.vue'
import { enrichWatchList } from '../../lib/watch.js'
import { recordBySku } from '../../lib/history.js'
import { loadCatalog } from '../../lib/catalog.js'
import {
  list as storeEntries,
  removeWatch,
  restoreWatch,
  updateTarget,
  seed,
} from '../../lib/watchlist-store.js'

const props = defineProps({
  // Inject the raw watchlist (tests). When absent, load the real localStorage one.
  list: { type: Array, default: null },
})

const emit = defineEmits(['view'])

// The real catalog, keyed by sku, so a 查看 opens the FULL detail product (the
// enriched card only carries current/target; the detail needs basePrice/stock).
const catalogBySku = new Map(
  loadCatalog().filter((p) => p && p.sku != null).map((p) => [String(p.sku), p]),
)

// D1: the watchlist lives in the reactive store (watchlist-store.js), not a local
// ref. Tests inject a list (seed); the real app seeds from localStorage at module
// load and the store persists every mutation.
if (Array.isArray(props.list)) seed(props.list)

// Enrich each raw item with its history record + catalog product.
const items = computed(() =>
  enrichWatchList(storeEntries(), (sku) => recordBySku(sku), (sku) => catalogBySku.get(String(sku)) ?? null),
)

// ── 調整目標 bottom sheet (point 3) ───────────────────────────────────────────
const sheet = ref(null) // the item being adjusted (null = closed)
const sheetTarget = ref(null)
function openAdjust(item) {
  sheet.value = item
  // Seed from the item's current target, or its current price.
  sheetTarget.value = item.target != null ? item.target : item.current
}
function closeSheet() {
  sheet.value = null
  sheetTarget.value = null
}
// The 3 快捷 presets (the mockup's 歷史最低 / 現價 -10% / 目前價).
function presetLow() {
  const item = sheet.value
  if (item && item.low != null) sheetTarget.value = item.low
}
function presetDrop10() {
  const item = sheet.value
  if (item && item.current != null) sheetTarget.value = Math.round(item.current * 0.9)
}
function presetNow() {
  const item = sheet.value
  if (item && item.current != null) sheetTarget.value = item.current
}
function saveAdjust() {
  const item = sheet.value
  if (!item) return
  const t = Number(sheetTarget.value)
  if (Number.isFinite(t) && t > 0) {
    updateTarget(item.sku, t) // store mutates threshold.target + persists (D1)
  }
  closeSheet()
}

// ── 取消追蹤 confirm + 恢復 snackbar（#83 修正 2/3）─────────────────────────────────
// 修正 2：heart 點擊先開置中確認對話框（mockup img_850a029993e0 為設計 SSOT），
// 確認後才真正移除並顯示 恢復 snackbar；取消只關閉對話框、品項維持追蹤。
const confirm = ref(null) // 等待確認取消追蹤的品項（null = 關閉）
const confirmDialogEl = ref(null) // 對話框元素（開啟後把焦點移入）
let confirmOpenerEl = null // 開啟對話框的 heart 按鈕（關閉後歸還焦點）
function openUntrack(item, evt) {
  confirm.value = item
  // 焦點管理：記錄觸發元素，開 dialog 後把焦點移入；Esc / 取消後歸還。
  confirmOpenerEl = evt?.currentTarget ?? document.activeElement
  nextTick(() => {
    const el = confirmDialogEl.value
    if (el) el.focus()
  })
}
function cancelUntrack() {
  confirm.value = null
  if (confirmOpenerEl && typeof confirmOpenerEl.focus === 'function') {
    confirmOpenerEl.focus()
  }
  confirmOpenerEl = null
}
function onConfirmKeydown(e) {
  if (e.key === 'Escape') {
    e.stopPropagation()
    cancelUntrack()
  }
}

// 修正 3：snackbar 用左右 margin 撐滿（4px grid），不再 left:50% +
// translateX(-50%)（shrink-to-fit 會壓到 ~50vw 窄塊）。
const snackbar = ref(null) // { sku, name, raw } of the just-removed entry
let snackbarTimer = null
function confirmUntrack() {
  const item = confirm.value
  if (!item) return
  const removed = removeWatch(item.sku) // store removes + persists offline
  if (confirmOpenerEl && typeof confirmOpenerEl.focus === 'function') {
    confirmOpenerEl.focus()
  }
  confirmOpenerEl = null
  confirm.value = null
  if (!removed) return
  snackbar.value = { sku: item.sku, name: item.name, raw: removed }
  if (snackbarTimer) clearTimeout(snackbarTimer)
  snackbarTimer = setTimeout(() => {
    snackbar.value = null
  }, 10000) // 10s 後自動消失
}
function restore() {
  const s = snackbar.value
  if (!s) return
  restoreWatch(s.raw) // store re-adds + persists offline
  snackbar.value = null
  if (snackbarTimer) clearTimeout(snackbarTimer)
}
// #83 D4：× 關閉只收合 snackbar（取消追蹤本身維持已移除，不恢復）。
function dismissSnackbar() {
  snackbar.value = null
  if (snackbarTimer) clearTimeout(snackbarTimer)
}

// 查看 → hand the FULL catalog product to the parent (MobileApp's openDetail
// sets selectedProduct, so it needs basePrice/stock — the enriched card only
// carries current/target, so look up the catalog item; fall back to the card).
function onView(item) {
  const product = catalogBySku.get(String(item.sku)) || item
  emit('view', product)
}

// Sparkline expand/collapse state per sku (default collapsed — point 4).
const expanded = ref({})
function toggleTrend(sku) {
  expanded.value = { ...expanded.value, [String(sku)]: !expanded.value[String(sku)] }
}
</script>

<template>
  <section class="w-list" data-tab="watch" :aria-label="'追蹤'">
    <!-- section head: "N 筆 · 追蹤" + an add button -->
    <header class="w-head">
      <div class="w-head-left">
        <h2 class="w-head-title">
          <span class="w-head-count">{{ items.length }} 筆</span> · 追蹤
        </h2>
        <p v-if="items.length" class="w-head-sub">
          含 {{ items.map((i) => i.name).filter(Boolean).slice(0, 3).join('、') }}
          <span v-if="items.length > 3">…</span>
        </p>
      </div>
      <button type="button" class="w-add" aria-label="新增追蹤">
        <MobileIcon name="box" :size="18" title="" />
      </button>
    </header>

    <!-- empty state (point 5) -->
    <div v-if="!items.length" class="w-empty">
      <div class="w-empty-ico">
        <MobileIcon name="heart" :size="32" title="" />
      </div>
      <p class="w-empty-title">尚未追蹤任何商品</p>
      <p class="w-empty-sub">在商品頁點「追蹤」，到價時我們會通知你。</p>
      <button type="button" class="w-empty-cta">瀏覽特價商品</button>
    </div>

    <!-- the list of cards -->
    <ul v-else class="w-cards">
      <li v-for="item in items" :key="item.sku" class="w-cards-item">
        <WatchCard
          :item="item"
          :expanded="!!expanded[String(item.sku)]"
          @view="onView"
          @adjust="openAdjust"
          @untrack="openUntrack"
          @toggle="toggleTrend"
        />
      </li>
    </ul>

    <!-- 調整目標 bottom sheet (point 3) -->
    <div v-if="sheet" class="w-sheet-overlay" @click.self="closeSheet">
      <div class="w-sheet" role="dialog" aria-modal="true" aria-label="調整目標價">
        <h3 class="w-sheet-title">調整目標價</h3>
        <p class="w-sheet-sub">{{ sheet.name }}</p>
        <label class="w-field">
          <span class="w-field-label">目標價 ($)</span>
          <input
            v-model.number="sheetTarget"
            type="number"
            class="w-field-input"
            inputmode="numeric"
            aria-label="目標價"
            @keydown.enter="saveAdjust"
          />
        </label>
        <div class="w-presets">
          <button type="button" class="w-preset" @click="presetLow">歷史最低</button>
          <button type="button" class="w-preset" @click="presetDrop10">現價 -10%</button>
          <button type="button" class="w-preset" @click="presetNow">目前價</button>
        </div>
        <div class="w-sheet-actions">
          <button type="button" class="w-sheet-btn" @click="closeSheet">取消</button>
          <button type="button" class="w-sheet-btn w-sheet-btn--primary" @click="saveAdjust">
            儲存
          </button>
        </div>
      </div>
    </div>

    <!-- 取消追蹤確認對話框（#83 修正 2；設計 SSOT = mockup：置中奶油卡、
         粗體標題、灰色說明、等寬雙按鈕 — 取消為線框、確認為實心紅） -->
    <div v-if="confirm" class="w-confirm-overlay" @click.self="cancelUntrack">
      <div
        ref="confirmDialogEl"
        class="w-confirm"
        role="dialog"
        aria-modal="true"
        tabindex="-1"
        :aria-label="`取消追蹤 ${confirm.name || ''}`"
        @keydown="onConfirmKeydown"
      >
        <h3 class="w-confirm-title">取消追蹤 {{ confirm.name }}</h3>
        <p class="w-confirm-sub">此品項將從追蹤清單移除，不再收到到價提醒。可隨時重新加入。</p>
        <div class="w-confirm-actions">
          <button type="button" class="w-confirm-btn" @click="cancelUntrack">取消</button>
          <button type="button" class="w-confirm-btn w-confirm-btn--danger" @click="confirmUntrack">
            確認
          </button>
        </div>
      </div>
    </div>

    <!-- 恢復 snackbar（取消追蹤後 10s 內可一鍵恢復；左右留 margin 撐滿寬度） -->
    <div v-if="snackbar" class="w-snackbar" role="status">
      <span class="w-snackbar-text">已取消追蹤 {{ snackbar.name }}</span>
      <button type="button" class="w-snackbar-restore" @click="restore">恢復</button>
      <!-- #83 D4：× 關閉按鈕（只收合 snackbar，取消追蹤維持已移除、不恢復） -->
      <button type="button" class="w-snackbar-close" aria-label="關閉" @click="dismissSnackbar">
        <MobileIcon name="close" :size="16" title="關閉" />
      </button>
    </div>
  </section>
</template>

<style scoped>
/* 追蹤 container. Colours via var(--m-*) / spacing via var(--sp-*) / radius via
 * var(--radius*) — no raw hex (gate 48). */
.w-list {
  display: flex;
  flex-direction: column;
}

/* section head */
.w-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-2);
  margin-bottom: var(--sp-3);
}
.w-head-title {
  margin: 0;
  font-size: 1.1rem;
  font-weight: 700;
  color: var(--m-ink);
}
.w-head-count {
  color: var(--m-brand);
}
.w-head-sub {
  margin: var(--sp-1) 0 0;
  font-size: 0.74rem;
  color: var(--m-muted);
}
.w-add {
  flex: 0 0 auto;
  width: 36px;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--m-hairline);
  border-radius: var(--radius);
  background: var(--m-card);
  color: var(--m-ink-2);
  cursor: pointer;
}
.w-add:hover {
  color: var(--m-brand);
  border-color: var(--m-brand);
}
.w-add:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}

/* the card column */
.w-cards {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
}

/* empty state */
.w-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--sp-2);
  text-align: center;
  padding: var(--sp-8) var(--sp-4);
  min-height: 50%;
}
.w-empty-ico {
  width: 56px;
  height: 56px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-lg);
  background: var(--m-soft);
  color: var(--m-muted);
}
.w-empty-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  color: var(--m-ink);
}
.w-empty-sub {
  margin: 0;
  font-size: 0.8rem;
  color: var(--m-muted);
}
.w-empty-cta {
  margin-top: var(--sp-2);
  padding: var(--sp-2) var(--sp-4);
  border: none;
  border-radius: var(--radius-pill);
  background: var(--m-brand);
  color: var(--m-brand-ink);
  font-size: 0.85rem;
  font-weight: 600;
  cursor: pointer;
  font-family: var(--font-sans);
}
.w-empty-cta:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}

/* 調整目標 bottom sheet */
.w-sheet-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: var(--m-overlay);
  display: flex;
  align-items: flex-end;
}
.w-sheet {
  width: 100%;
  background: var(--m-card);
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  padding: var(--sp-4);
  padding-bottom: calc(var(--sp-4) + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid var(--m-hairline);
}
.w-sheet-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  color: var(--m-ink);
}
.w-sheet-sub {
  margin: var(--sp-1) 0 var(--sp-3);
  font-size: 0.8rem;
  color: var(--m-ink-2);
}
.w-field {
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
}
.w-field-label {
  font-size: 0.74rem;
  color: var(--m-ink-2);
}
.w-field-input {
  padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--m-hairline);
  border-radius: var(--radius);
  background: var(--m-soft);
  color: var(--m-ink);
  font-size: 1.1rem;
  font-weight: 600;
  min-height: 44px;
  font-family: var(--font-sans);
}
.w-field-input:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}
.w-presets {
  display: flex;
  gap: var(--sp-2);
  margin: var(--sp-3) 0;
}
.w-preset {
  flex: 1 1 0;
  padding: var(--sp-2);
  border: 1px solid var(--m-hairline);
  border-radius: var(--radius);
  background: var(--m-card);
  color: var(--m-ink-2);
  font-size: 0.76rem;
  cursor: pointer;
  font-family: var(--font-sans);
}
.w-preset:hover {
  color: var(--m-brand);
  border-color: var(--m-brand);
}
.w-preset:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}
.w-sheet-actions {
  display: flex;
  gap: var(--sp-2);
}
.w-sheet-btn {
  flex: 1 1 0;
  padding: var(--sp-3);
  border: 1px solid var(--m-hairline);
  border-radius: var(--radius);
  background: var(--m-card);
  color: var(--m-ink-2);
  font-size: 0.9rem;
  font-weight: 600;
  cursor: pointer;
  font-family: var(--font-sans);
}
.w-sheet-btn--primary {
  background: var(--m-brand);
  color: var(--m-brand-ink);
  border-color: transparent;
}
.w-sheet-btn:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}

/* 取消追蹤確認對話框（#83 修正 2；mockup 設計：置中奶油卡 + 等寬雙按鈕，
 * 取消 = 線框墨色、確認 = 實心紅底淺色字） */
.w-confirm-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: var(--m-overlay);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--sp-4);
}
.w-confirm {
  width: 100%;
  max-width: 320px;
  background: var(--m-card);
  border-radius: var(--radius-lg);
  padding: var(--sp-4);
  text-align: center;
}
.w-confirm-title {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 700;
  color: var(--m-ink);
}
.w-confirm-sub {
  margin: var(--sp-2) 0 var(--sp-4);
  font-size: 0.85rem;
  line-height: 1.6;
  color: var(--m-ink-2);
}
.w-confirm-actions {
  display: flex;
  gap: var(--sp-3);
}
.w-confirm-btn {
  flex: 1 1 0;
  padding: var(--sp-3);
  border: 1px solid var(--m-hairline);
  border-radius: var(--radius);
  background: var(--m-card);
  color: var(--m-ink);
  font-size: 0.9rem;
  font-weight: 600;
  cursor: pointer;
  font-family: var(--font-sans);
}
.w-confirm-btn--danger {
  background: var(--m-price);
  color: var(--m-brand-ink);
  border-color: transparent;
}
.w-confirm-btn:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}

/* 恢復 snackbar（#83 修正 3）：左右 margin 撐滿（4px grid），不再
 * left:50% + translateX(-50%)（shrink-to-fit 上限 ~50vw 造成窄塊）；
 * 文字 flex:1 可換行至多約 2 行，恢復按鈕 flex:none 固定右側。 */
.w-snackbar {
  position: fixed;
  left: var(--sp-4);
  right: var(--sp-4);
  bottom: calc(var(--sp-8) + env(safe-area-inset-bottom, 0px));
  z-index: 70;
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-3) var(--sp-4);
  background: var(--m-ink);
  color: var(--m-brand-ink);
  border-radius: var(--radius);
  box-shadow: var(--m-shadow);
}
.w-snackbar-text {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 0.82rem;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.w-snackbar-restore {
  flex: none;
  border: none;
  background: transparent;
  color: var(--m-warm);
  font-size: 0.82rem;
  font-weight: 700;
  cursor: pointer;
  font-family: var(--font-sans);
}
.w-snackbar-restore:focus-visible {
  outline: 2px solid var(--m-warm);
  outline-offset: 2px;
}
/* #83 D4：× 關閉按鈕 — 固定右側、32px 觸控熱區（4px grid），ring 與 恢復一致 */
.w-snackbar-close {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--m-brand-ink);
  cursor: pointer;
}
.w-snackbar-close:focus-visible {
  outline: 2px solid var(--m-brand-ink);
  outline-offset: 2px;
}
</style>
