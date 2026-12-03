<script setup>
// WatchMobile.vue — the 追蹤 (Watch) tab's container (#64, mockup B).
//
// Renders the user's watchlist as a column of WatchCards + a section head
// ("N 筆 · 追蹤") + an add button, degrading to the empty state when the list is
// empty (point 5). It OWNS the two mutating flows the card emits:
//   • 調整目標 (Adjust Target) — a Bottom Sheet (reusing the price-target edit
//     pattern: a number field + 3 快捷 chips), persisted via saveWatchlist.
//   • 取消追蹤 (Untrack) — heart → a confirm dialog → remove it, then a
//     "復原" snackbar (re-add) for a few seconds.
//
// Data is the OFFLINE watchlist (lib/watchlist.js, localStorage-backed) enriched
// with each sku's baked costco-history record (history.js recordBySku) + verdict
// (lib/watch.js) — zero network, matching the app's offline-first contract.
//
// A `list` prop injects the raw watchlist (used by the test to control the data
// layer without a live localStorage); when absent the view loads the real one via
// loadWatchlist() and persists its own add/remove/adjust mutations with
// saveWatchlist() — watchlist.js is a plain load/save store (no pub/sub), so the
// view keeps a single reactive copy.
// Colours resolve ONLY through the warm token scope var(--m-*) (declared on
// .mobile-app) / --sp-* / --radius* — no raw hex (sloplint gate 48). Icons are
// MobileIcon line-icons (gate 30a: no emoji).
import { ref, computed } from 'vue'
import WatchCard from './WatchCard.vue'
import MobileIcon from './MobileIcon.vue'
import { enrichWatchList } from '../../lib/watch.js'
import { recordBySku } from '../../lib/history.js'
import { loadCatalog } from '../../lib/catalog.js'
import { loadWatchlist, saveWatchlist } from '../../lib/watchlist.js'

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

// The raw watchlist — injected when `list` is set, else the live localStorage one.
// watchlist.js is a plain load/save store (no pub/sub), so the view keeps a
// single reactive copy and persists on every change.
const isInjected = !!props.list
const rawList = ref(props.list ? [...props.list] : loadWatchlist())

// Persist the view's copy back to localStorage — a no-op when a `list` prop is
// injected, so the test owns its data + never touches real storage.
function persist() {
  if (!isInjected) saveWatchlist(rawList.value)
}

// Enrich each raw item with its history record + catalog product.
const items = computed(() =>
  enrichWatchList(rawList.value, (sku) => recordBySku(sku), (sku) => catalogBySku.get(String(sku)) ?? null),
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
    rawList.value = rawList.value.map((r) =>
      String(r.sku) === String(item.sku)
        ? { ...r, threshold: { ...(r.threshold || {}), target: t } }
        : r,
    )
    persist()
  }
  closeSheet()
}

// ── 取消追蹤 confirm + 復原 snackbar (point 4) ────────────────────────────────
const confirm = ref(null) // the item awaiting untrack confirmation
function openUntrack(item) {
  confirm.value = item
}
function cancelUntrack() {
  confirm.value = null
}
const snackbar = ref(null) // { sku, name, threshold } of the just-removed item
let snackbarTimer = null
function confirmUntrack() {
  const item = confirm.value
  if (!item) return
  // Remember the raw item so 復原 can restore it verbatim.
  const raw = rawList.value.find((r) => String(r.sku) === String(item.sku)) || item
  rawList.value = rawList.value.filter((r) => String(r.sku) !== String(item.sku))
  persist()
  snackbar.value = {
    sku: item.sku,
    name: item.name,
    raw,
  }
  confirm.value = null
  if (snackbarTimer) clearTimeout(snackbarTimer)
  snackbarTimer = setTimeout(() => {
    snackbar.value = null
  }, 4000)
}
function restore() {
  const s = snackbar.value
  if (!s) return
  rawList.value = [...rawList.value, s.raw]
  persist()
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

    <!-- 取消追蹤 confirm dialog (point 4) -->
    <div v-if="confirm" class="w-confirm-overlay" @click.self="cancelUntrack">
      <div class="w-confirm" role="dialog" aria-modal="true" aria-label="取消追蹤">
        <p class="w-confirm-title">確定要取消追蹤嗎？</p>
        <p class="w-confirm-sub">{{ confirm.name }}</p>
        <div class="w-confirm-actions">
          <button type="button" class="w-confirm-btn" @click="cancelUntrack">取消</button>
          <button type="button" class="w-confirm-btn w-confirm-btn--danger" @click="confirmUntrack">
            確定取消
          </button>
        </div>
      </div>
    </div>

    <!-- 復原 snackbar (point 4: the untrack is reversible for a few seconds) -->
    <div v-if="snackbar" class="w-snackbar" role="status">
      <span class="w-snackbar-text">已取消追蹤 {{ snackbar.name }}</span>
      <button type="button" class="w-snackbar-restore" @click="restore">復原</button>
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

/* 取消追蹤 confirm dialog */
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
  font-size: 1rem;
  font-weight: 700;
  color: var(--m-ink);
}
.w-confirm-sub {
  margin: var(--sp-2) 0 var(--sp-4);
  font-size: 0.85rem;
  color: var(--m-ink-2);
}
.w-confirm-actions {
  display: flex;
  gap: var(--sp-2);
}
.w-confirm-btn {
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
.w-confirm-btn--danger {
  background: var(--m-brand);
  color: var(--m-brand-ink);
  border-color: transparent;
}
.w-confirm-btn:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}

/* 復原 snackbar */
.w-snackbar {
  position: fixed;
  left: 50%;
  bottom: calc(var(--sp-8) + env(safe-area-inset-bottom, 0px));
  transform: translateX(-50%);
  z-index: 70;
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-3) var(--sp-4);
  background: var(--m-ink);
  color: var(--m-brand-ink);
  border-radius: var(--radius-pill);
  box-shadow: var(--m-shadow);
}
.w-snackbar-text {
  font-size: 0.82rem;
}
.w-snackbar-restore {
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
</style>
