<script setup>
// MeMobile.vue — the 我的 (Profile) tab's container (#66, mockup my-tab-v4.html).
//
// Three cards on the cream field:
//   • 追蹤概覽 — 3 stat tiles counted from the live watchlist (追蹤中 / 已達標 /
//     接近高點). 已達標 = price already ≤ target (hit); 接近高點 = the verdict reads
//     near_high. Counts come from the real enriched data, never fabricated.
//   • 我的資料 / 隱私 — 備份 (export JSON), 還原 (import JSON), 清除本地資料
//     (the established two-step arm → bottom-sheet confirm), 儲存空間 (real
//     localStorage usage, N/A when unmeasurable), 離線狀態 (online badge + 上次同步).
//   • 關於 — 版本 / 資料來源 / 離線可用 / 更新紀錄 (an external Changelog link).
//
// Data is the OFFLINE watchlist (lib/watchlist.js, localStorage-backed) enriched
// with each sku's baked record (history.js) + verdict (lib/watch.js) — zero network,
// matching the app's offline-first contract. A `list` prop injects the watchlist
// (used by the test to control the data layer without live localStorage); the live
// data itself is the reactive watchlist store (#82), which persists on every write.
// Colours resolve ONLY through the warm token scope var(--m-*) / --sp-* / --radius*
// — no raw hex (sloplint gate 48). Icons are MobileIcon line-icons (gate 30a: no emoji).
import { ref, computed } from 'vue'
import MobileIcon from './MobileIcon.vue'
import { loadCatalog } from '../../lib/catalog.js'
import { recordBySku } from '../../lib/history.js'
import { enrichWatchList } from '../../lib/watch.js'
import {
  saveWatchlist,
  deserializeWatchlist,
  buildExportBlob,
} from '../../lib/watchlist.js'
import { list as storeList, seed } from '../../lib/watchlist-store.js'
import { saveItems } from '../../lib/storage.js'

const props = defineProps({
  // Inject the raw watchlist (tests): seeds the reactive store. Absent → the
  // store (seeded from localStorage) is the data source.
  list: { type: Array, default: null },
})

// ── data layer (the OFFLINE watchlist + its baked records) ────────────────────
// #82: the watchlist store (lib/watchlist-store.js) is the SSOT — this view reads
// its reactive list(), so a watch/unwatch on any card updates the 追蹤中 count
// here immediately. An injected `list` prop seeds the store at mount, keeping the
// test's data-injection contract on top of the store.
const isInjected = !!props.list
if (isInjected) seed(props.list)

const catalogBySku = new Map(
  loadCatalog()
    .filter((p) => p && p.sku != null)
    .map((p) => [String(p.sku), p]),
)

// Enrich each raw item with its history record + catalog product (for the verdict).
// list() is the store's reactive array — any mutation anywhere re-runs this.
const items = computed(() =>
  enrichWatchList(
    storeList(),
    (sku) => recordBySku(sku),
    (sku) => catalogBySku.get(String(sku)) ?? null,
  ),
)

// ── 追蹤概覽 stats (counted from the real enriched data) ──────────────────────
const stats = computed(() => {
  const all = items.value
  return {
    total: all.length,
    reached: all.filter((i) => i.hit).length, // 已達標: price ≤ target
    nearHigh: all.filter((i) => i.verdict.level === 'warn').length, // 接近高點
  }
})

// ── 關於 / 資料來源 ──────────────────────────────────────────────────────────
const APP_VERSION = '1.0.0'
// 全庫 count is the real baked catalog size (10,049 項) — never a fabricated number.
const catalogCount = computed(() => loadCatalog().length)

// ── 儲存空間 (real localStorage usage; N/A when unmeasurable) ──────────────────
const STORAGE_KEYS = ['price-monitor.items', 'price-monitor.watchlist', 'price-monitor.lastSync']
function measureStorage() {
  try {
    let bytes = 0
    for (const key of STORAGE_KEYS) {
      const v = localStorage.getItem(key)
      if (v) bytes += v.length + key.length + 2
    }
    return { used: bytes, ok: true }
  } catch {
    return { used: null, ok: false }
  }
}
const storage = computed(measureStorage)
// A nominal 5 MB headroom scales the bar; the shown NUMBER is the real used bytes,
// so N/A stays honest when the store can't be measured.
const STORAGE_QUOTA = 5 * 1024 * 1024
const storagePct = computed(() =>
  !storage.value.ok || storage.value.used == null
    ? null
    : Math.min(100, Math.round((storage.value.used / STORAGE_QUOTA) * 100)),
)
const storageLabel = computed(() => {
  if (!storage.value.ok || storage.value.used == null) return 'N/A'
  const used = storage.value.used
  if (used >= 1024 * 1024) return `${(used / (1024 * 1024)).toFixed(1)} MB`
  if (used >= 1024) return `${(used / 1024).toFixed(1)} KB`
  return `${used} B`
})

// ── 離線狀態 / 上次同步 (N/A when there is no history / no navigator signal) ────
const online = computed(() => {
  // navigator.onLine may be undefined (jsdom) → N/A; never fake a value.
  if (typeof navigator === 'undefined' || navigator.onLine === undefined) return null
  return navigator.onLine ? 'online' : 'offline'
})
const lastSyncLabel = computed(() => {
  let ts = null
  try {
    ts = localStorage.getItem('price-monitor.lastSync')
  } catch {
    ts = null
  }
  return ts ? `上次同步：${ts}` : '上次同步：尚無歷史'
})

// ── 備份 (export the watchlist to a downloadable JSON) ────────────────────────
function backup() {
  try {
    // buildExportBlob takes the raw list (it serialises internally) and returns
    // null when Blob is unavailable — the UI only downloads when it can.
    const blob = buildExportBlob(storeList())
    if (!blob || typeof URL === 'undefined' || !URL.createObjectURL) return
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'costco-watchlist.json'
    a.click()
    URL.revokeObjectURL(url)
  } catch {
    // download unavailable (offline / jsdom) — no-op, never throw to the user.
  }
}

// ── 還原 (import a JSON watchlist via a hidden file input) ────────────────────
const fileInput = ref(null)
function chooseRestore() {
  fileInput.value?.click()
}
async function readText(file) {
  if (file && typeof file.text === 'function') return file.text()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(file)
  })
}
async function onRestoreFile(ev) {
  const file = ev?.target?.files?.[0]
  if (!file) return
  try {
    // deserializeWatchlist takes the raw JSON string and returns { entries, errors };
    // keep the valid entries, drop any bad rows (never corrupt the store).
    const { entries } = deserializeWatchlist(await readText(file))
    seed(entries)
    if (!isInjected) saveWatchlist(storeList())
  } catch {
    // malformed / non-watchlist JSON — keep the current data, never corrupt it.
  }
}

// ── 清除本地資料 — the established two-step arm → bottom-sheet confirm ──────────
// First tap arms a 3s window (a shrinking bar shows the countdown); a second tap
// inside that window opens the bottom sheet. 取消 / 遮罩 disarms; 確定清除 wipes
// both the watchlist and the item store. Mirrors the mockup my-tab-v4.html.
const clearArmed = ref(false)
const clearProgress = ref(0)
const clearSheet = ref(false)
let clearTimer = null

function armClear() {
  if (!clearArmed.value) {
    clearArmed.value = true
    clearProgress.value = 1
    clearTimer = setInterval(() => {
      clearProgress.value = Math.max(0, clearProgress.value - 0.05)
      if (clearProgress.value <= 0) disarmClear()
    }, 50)
    return
  }
  clearSheet.value = true
}
function disarmClear() {
  clearArmed.value = false
  clearProgress.value = 0
  if (clearTimer) {
    clearInterval(clearTimer)
    clearTimer = null
  }
}
function closeClearSheet() {
  clearSheet.value = false
  disarmClear()
}
function confirmClear() {
  clearSheet.value = false
  disarmClear()
  seed([])
  if (!isInjected) {
    saveWatchlist(storeList())
    // Wipe the item store (歷史) too; no-op when a `list` prop is injected (test).
    saveItems([])
  }
}
</script>

<template>
  <section class="me-list" data-tab="me" aria-label="我的">
    <!-- ① 追蹤概覽 -->
    <section class="me-sec" data-section="overview">
      <header class="me-sec-head">
        <div class="me-sec-ico">
          <MobileIcon name="heart" :size="18" title="" />
        </div>
        <div>
          <h2 class="me-sec-title">追蹤概覽</h2>
          <p v-if="stats.total" class="me-sec-sub">你追蹤 {{ stats.total }} 件商品</p>
          <p v-else class="me-sec-sub">尚未追蹤任何商品</p>
        </div>
      </header>
      <div class="me-stat-grid">
        <div class="me-stat">
          <span class="me-stat-val" data-stat="total">{{ stats.total }}</span>
          <span class="me-stat-label">追蹤中</span>
        </div>
        <div class="me-stat me-stat--good">
          <span class="me-stat-val" data-stat="reached">
            {{ stats.reached }}
            <span v-if="stats.reached" class="me-dot me-dot--good" aria-hidden="true"></span>
          </span>
          <span class="me-stat-label">已達標</span>
        </div>
        <div class="me-stat me-stat--warn">
          <span class="me-stat-val" data-stat="nearHigh">
            {{ stats.nearHigh }}
            <span v-if="stats.nearHigh" class="me-dot me-dot--warn" aria-hidden="true"></span>
          </span>
          <span class="me-stat-label">接近高點</span>
        </div>
      </div>
    </section>

    <!-- ② 我的資料 / 隱私 -->
    <section class="me-sec" data-section="data">
      <header class="me-sec-head">
        <div class="me-sec-ico">
          <MobileIcon name="grid" :size="18" title="" />
        </div>
        <div>
          <h2 class="me-sec-title">我的資料 / 隱私</h2>
          <p class="me-sec-sub">本機管理，資料留在你裝置上</p>
        </div>
      </header>

      <div class="me-rows">
        <button type="button" class="me-row" data-act="backup" @click="backup">
          <span class="me-row-ico">
            <MobileIcon name="download" :size="18" title="" />
          </span>
          <span class="me-row-main">
            <span class="me-row-title">備份資料</span>
            <span class="me-row-sub">匯出 JSON</span>
          </span>
          <span class="me-row-btn">備份</span>
        </button>

        <button type="button" class="me-row" data-act="restore" @click="chooseRestore">
          <span class="me-row-ico">
            <MobileIcon name="upload" :size="18" title="" />
          </span>
          <span class="me-row-main">
            <span class="me-row-title">還原資料</span>
            <span class="me-row-sub">匯入 JSON</span>
          </span>
          <span class="me-row-btn">還原</span>
        </button>

        <button
          type="button"
          class="me-row me-row--danger"
          data-act="clear"
          :class="{ 'me-row--armed': clearArmed }"
          @click="armClear"
        >
          <span class="me-row-ico">
            <MobileIcon name="alert" :size="18" title="" />
          </span>
          <span class="me-row-main">
            <span class="me-row-title">清除本地資料</span>
            <span v-if="!clearArmed" class="me-row-sub">刪除本機追蹤與歷史，無法復原</span>
            <span v-else class="me-arm">
              再按一次以清除
              <span class="me-arm-bar">
                <span class="me-arm-fill" :style="{ width: clearProgress * 100 + '%' }"></span>
              </span>
            </span>
          </span>
          <MobileIcon v-if="!clearArmed" name="chev" :size="18" class="me-row-chev" title="" />
        </button>

        <div class="me-row" data-act="storage">
          <span class="me-row-ico">
            <MobileIcon name="database" :size="18" title="" />
          </span>
          <span class="me-row-main">
            <span class="me-row-title">儲存空間</span>
            <span class="me-storage">
              <span class="me-storage-bar">
                <span
                  class="me-storage-fill"
                  :style="storagePct == null ? undefined : { width: storagePct + '%' }"
                ></span>
              </span>
              <span class="me-storage-val">{{ storageLabel }}</span>
            </span>
          </span>
        </div>

        <div class="me-row" data-act="offline">
          <span class="me-row-ico">
            <MobileIcon name="wifi-off" :size="18" title="" />
          </span>
          <span class="me-row-main">
            <span class="me-row-title">離線狀態</span>
            <span class="me-row-sub">
              <span
                class="me-badge"
                :class="
                  online === 'online'
                    ? 'me-badge--online'
                    : online === 'offline'
                      ? 'me-badge--offline'
                      : 'me-badge--na'
                "
              >
                <span class="me-badge-dot" aria-hidden="true"></span>
                <template v-if="online === 'online'">線上</template>
                <template v-else-if="online === 'offline'">離線</template>
                <template v-else>N/A</template>
              </span>
              · {{ lastSyncLabel }}
            </span>
          </span>
        </div>
      </div>
    </section>

    <!-- ③ 關於 -->
    <section class="me-sec" data-section="about">
      <header class="me-sec-head">
        <div class="me-sec-ico">
          <MobileIcon name="box" :size="18" title="" />
        </div>
        <div>
          <h2 class="me-sec-title">關於</h2>
        </div>
      </header>
      <div class="me-about">
        <div class="me-about-row">
          <span class="me-about-k">版本</span>
          <span class="me-about-v">v{{ APP_VERSION }} · 本地版</span>
        </div>
        <div class="me-about-row">
          <span class="me-about-k">資料來源</span>
          <span class="me-about-v">Costco 全庫 {{ catalogCount.toLocaleString() }} 項 + MVM 檔期</span>
        </div>
        <div class="me-about-row">
          <span class="me-about-k">離線可用</span>
          <span class="me-about-v">PWA · 本地運算</span>
        </div>
        <a
          class="me-about-row"
          href="https://github.com/kimifinal/price-monitor-pwa/releases"
          target="_blank"
          rel="noopener"
        >
          <span class="me-about-k">更新紀錄</span>
          <span class="me-about-v me-about-v--link">
            檢視 Changelog
            <MobileIcon name="external" :size="14" title="" />
          </span>
        </a>
      </div>
    </section>

    <footer class="me-foot">
      <div class="me-foot-app">
        <div class="me-foot-logo">
          <MobileIcon name="heart" :size="20" title="" />
        </div>
        <div>
          <p class="me-foot-name">好市多雷達</p>
          <p class="me-foot-line">v{{ APP_VERSION }} · 本地版</p>
        </div>
      </div>
      <div class="me-foot-dots">
        <span class="me-dot-2"></span>
        <span class="me-dot-2"></span>
        <span class="me-dot-2"></span>
      </div>
    </footer>

    <!-- 還原的隱藏檔位 -->
    <input
      ref="fileInput"
      type="file"
      accept="application/json,.json"
      class="me-file"
      aria-label="還原資料 JSON"
      @change="onRestoreFile"
    />

    <!-- 清除本地資料 bottom sheet (the second step of the two-step confirm) -->
    <div v-if="clearSheet" class="me-sheet-overlay" @click.self="closeClearSheet">
      <div class="me-sheet" role="dialog" aria-modal="true" aria-label="清除本地資料">
        <h3 class="me-sheet-title">清除所有本地資料？</h3>
        <p class="me-sheet-sub">將刪除 {{ stats.total }} 件追蹤與全部歷史，無法復原。建議先備份。</p>
        <div class="me-sheet-actions">
          <button type="button" class="me-sheet-btn" @click="closeClearSheet">取消</button>
          <button type="button" class="me-sheet-btn me-sheet-btn--danger" @click="confirmClear">
            確定清除
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* 我的 container. Colours via var(--m-*) / spacing via var(--sp-*) / radius via
 * var(--radius*) / numerals via var(--font-sans) — no raw hex (gate 48). The
 * footer uses var(--m-soft) (warm off-white) instead of a near-white literal so
 * it clears the pure-white floor without a raw hex. */
.me-list {
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}

/* section card */
.me-sec {
  background: var(--m-card);
  border: 1px solid var(--m-hairline);
  border-radius: var(--radius-lg);
  padding: var(--sp-4);
}
.me-sec-head {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  margin-bottom: var(--sp-3);
}
.me-sec-ico {
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius);
  background: var(--m-soft);
  color: var(--m-muted);
}
.me-sec-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  color: var(--m-ink);
}
.me-sec-sub {
  margin: var(--sp-1) 0 0;
  font-size: 0.74rem;
  color: var(--m-muted);
}

/* ① 追蹤概覽 stat tiles */
.me-stat-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--sp-2);
}
.me-stat {
  text-align: center;
  padding: var(--sp-3) var(--sp-2);
  border-radius: var(--radius-lg);
  background: var(--m-soft);
}
.me-stat--good {
  border: 1px solid var(--m-good);
}
.me-stat--warn {
  border: 1px solid var(--m-warn);
}
.me-stat-val {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  font-size: 1.6rem;
  font-weight: 800;
  line-height: 1;
  color: var(--m-ink);
  font-family: var(--font-sans);
}
.me-stat--good .me-stat-val {
  color: var(--m-good);
}
.me-stat--warn .me-stat-val {
  color: var(--m-warn);
}
.me-stat-label {
  display: block;
  margin-top: var(--sp-1);
  font-size: 0.7rem;
  color: var(--m-muted);
}
.me-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.me-dot--good {
  background: var(--m-good);
}
.me-dot--warn {
  background: var(--m-warn);
}

/* ② rows */
.me-rows {
  border-top: 1px solid var(--m-hairline);
}
.me-row {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  width: 100%;
  padding: var(--sp-3) 0;
  border: none;
  border-bottom: 1px solid var(--m-hairline);
  background: transparent;
  cursor: pointer;
  text-align: left;
  font-family: var(--font-sans);
  border-radius: 0;
}
.me-row:last-child {
  border-bottom: none;
}
.me-row:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}
.me-row-ico {
  width: 32px;
  height: 32px;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius);
  background: var(--m-soft);
  color: var(--m-ink-2);
}
.me-row--danger .me-row-ico {
  color: var(--m-warn);
}
.me-row-main {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.me-row-title {
  font-size: 0.92rem;
  font-weight: 600;
  color: var(--m-ink);
}
.me-row-sub {
  font-size: 0.72rem;
  color: var(--m-muted);
}
.me-row-btn {
  flex: 0 0 auto;
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--m-brand);
  background: var(--m-soft);
  border-radius: var(--radius-pill);
  padding: var(--sp-1) var(--sp-3);
}
.me-row-btn--danger {
  color: var(--m-warn);
}
.me-row-chev {
  flex: 0 0 auto;
  color: var(--m-muted);
}
/* the armed state (first tap of the two-step confirm) */
.me-row--armed {
  background: var(--m-warn-bg);
  border-color: var(--m-warn);
}
.me-arm {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
  font-size: 0.72rem;
  color: var(--m-warn);
  font-weight: 600;
}
.me-arm-bar {
  flex: 1 1 auto;
  height: 4px;
  background: var(--m-warn-bg);
  border-radius: var(--radius-pill);
  overflow: hidden;
}
.me-arm-fill {
  display: block;
  height: 100%;
  background: var(--m-warn);
}

/* 儲存空間 progress bar */
.me-storage {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  margin-top: 2px;
}
.me-storage-bar {
  flex: 1 1 auto;
  height: 4px;
  background: var(--m-soft);
  border-radius: var(--radius-pill);
  overflow: hidden;
}
.me-storage-fill {
  display: block;
  height: 100%;
  background: var(--m-brand);
}
.me-storage-val {
  flex: 0 0 auto;
  font-size: 0.72rem;
  color: var(--m-muted);
  font-family: var(--font-sans);
}

/* 離線狀態 badge */
.me-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 0.72rem;
  font-weight: 600;
  padding: 2px var(--sp-2);
  border-radius: var(--radius-pill);
}
.me-badge-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.me-badge--online {
  background: var(--m-good);
  color: var(--m-brand-ink);
}
.me-badge--offline,
.me-badge--na {
  background: var(--m-warn-bg);
  color: var(--m-warn);
}

/* ③ 關於 */
.me-about {
  border-top: 1px solid var(--m-hairline);
}
.me-about-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: var(--sp-2) 0;
  border-bottom: 1px solid var(--m-hairline);
  text-decoration: none;
  color: inherit;
  font-family: var(--font-sans);
  cursor: default;
}
.me-about-row:last-child {
  border-bottom: none;
}
a.me-about-row {
  cursor: pointer;
}
a.me-about-row:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}
.me-about-k {
  flex: 0 0 auto;
  font-size: 0.84rem;
  color: var(--m-muted);
}
.me-about-v {
  flex: 1 1 auto;
  text-align: right;
  font-size: 0.84rem;
  font-weight: 600;
  color: var(--m-ink-2);
}
.me-about-v--link {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-1);
  color: var(--m-brand);
}

/* footer */
.me-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--sp-5) var(--sp-4) var(--sp-8);
  border-top: 1px solid var(--m-hairline);
  background: var(--m-soft);
}
.me-foot-app {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
}
.me-foot-logo {
  width: 40px;
  height: 40px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-lg);
  background: var(--m-brand);
  color: var(--m-brand-ink);
}
.me-foot-name {
  margin: 0;
  font-size: 0.9rem;
  font-weight: 700;
  color: var(--m-ink);
}
.me-foot-line {
  margin: 0;
  font-size: 0.68rem;
  color: var(--m-muted);
}
.me-foot-dots {
  display: flex;
  gap: 4px;
}
.me-dot-2 {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--m-hairline);
}

/* 還原 hidden file input */
.me-file {
  display: none;
}

/* 清除 bottom sheet (the second step of the two-step confirm) */
.me-sheet-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: var(--m-overlay);
  display: flex;
  align-items: flex-end;
}
.me-sheet {
  width: 100%;
  background: var(--m-card);
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  padding: var(--sp-4);
  padding-bottom: calc(var(--sp-4) + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid var(--m-hairline);
}
.me-sheet-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  color: var(--m-ink);
}
.me-sheet-sub {
  margin: var(--sp-1) 0 var(--sp-4);
  font-size: 0.82rem;
  color: var(--m-warn);
  line-height: 1.4;
}
.me-sheet-actions {
  display: flex;
  gap: var(--sp-2);
}
.me-sheet-btn {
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
.me-sheet-btn--danger {
  background: var(--m-warn);
  color: var(--m-brand-ink);
  border-color: transparent;
}
.me-sheet-btn:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}
</style>
