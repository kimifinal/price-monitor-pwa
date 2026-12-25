/**
 * live-data.js — #135 方案 D：runtime fetch master 上的最新資料。
 *
 * 問題：每日 cron（refresh-costco.yml）用 GITHUB_TOKEN 把 bake 推上 master，
 * 但 GitHub 設計上 bot 推送不觸發 workflow → Pages 部署只在 code merge 時跑 →
 * 線上站資料只隨 code merge 更新。解法：app 啟動時直接從
 * raw.githubusercontent.com 讀 master 上的最新資料檔，繞過 Pages 部署鏈。
 *
 * Fetch 路徑（皆為 bot 每日更新、GITHUB_TOKEN 推上 master 的 artifact）：
 *   - mvm.json        ← scripts/refresh_mvm.py（FRONTEND_BAKE，每日）
 *   - costco-history  ← scripts/refresh_snapshot.py（FRONTEND_SNAPSHOT，每日）；
 *     用 public/snapshot/ 路徑——src/data/ 那份是 #55 凍結副本（git 歷史僅
 *     一次 commit，bot 不更新），只當 bundled fallback。
 *   - catalog.json 不在此清單：全量型錄非 bot 每日更新（無任何 refresh
 *     script/workflow 寫它），維持 build-time import。
 *
 * 設計：
 *   - 兩個 shallowRef slot（liveMvm / liveHistory）：null = 尚無 live 資料。
 *     只有 shape 驗證通過（tabs/items 為陣列）才寫入，200 + 垃圾不汙染目錄。
 *   - loadLiveData() 為 bootstrap 入口：並行 fetch、6s 逾時、永不 throws。
 *     成功 → slot 填入；失敗/逾時/離線 → slot 留 null，消費者回落 bundled。
 *   - mvmDataState computed：給 MVM 目錄 honest 標籤用（live/loading/fallback）。
 *
 * SW 契約：cross-origin GET 走 passthroughStrategy（純網路、不 cache.put），
 * 所以 live JSON 不會被 SW 快取造成 staleness；離線時 fetch 失敗 → fallback。
 */
import { ref, shallowRef, computed } from 'vue'

/** raw.githubusercontent.com 的 master 分支根路徑。 */
export const LIVE_BASE =
  'https://raw.githubusercontent.com/kimifinal/price-monitor-pwa/master/'

/** bot 每日更新的兩個資料檔（repo-relative）。 */
export const LIVE_PATHS = {
  mvm: 'frontend/src/data/mvm.json',
  history: 'frontend/public/snapshot/costco-history.json',
}

/** 單一 fetch 的逾時毫秒數。 */
export const LIVE_TIMEOUT_MS = 6000

/**
 * Live MVM 檔期目錄 payload（shape-validated），或 null。
 * null 時消費者（loadMvmCatalog 等）回落 bundled import。
 * @type {import('vue').ShallowRef<object|null>}
 */
export const liveMvm = shallowRef(null)

/**
 * Live costco-history payload（shape-validated），或 null。
 * null 時消費者（recordBySku / newArrivals 等）回落 bundled import。
 * @type {import('vue').ShallowRef<object|null>}
 */
export const liveHistory = shallowRef(null)

/**
 * Bootstrap 狀態：'idle'（尚未開始）| 'loading'（fetch 進行中）|
 * 'live'（至少一個 slot 填入）| 'fallback'（兩個都失敗）。
 * @type {import('vue').Ref<string>}
 */
export const liveStatus = ref('idle')

/**
 * MVM 目錄的 honest 資料狀態，給 MvmCatalog / MvmMobileCatalog 的標籤用：
 *   - 'live'      → 正在顯示 master 最新 bake（不能再說「離線 baked」）
 *   - 'loading'   → 正在更新（idle 映射成 fallback：還沒開始，畫面上就是
 *                   bundled 副本，honest 標籤是「離線 baked」而非「更新中」）
 *   - 'fallback'  → 顯示 bundled 離線副本（更新失敗或尚未開始）
 * 注意：這是 per-MVM 的狀態——history 成功但 mvm 失敗時，MVM 仍為 fallback。
 * @type {import('vue').ComputedRef<string>}
 */
export const mvmDataState = computed(() => {
  if (liveMvm.value) return 'live'
  return liveStatus.value === 'loading' ? 'loading' : 'fallback'
})

/**
 * 帶逾時的 fetch JSON。可注入 fetchImpl（測試 seam）。永不靜默失敗：
 * 非 2xx、網路錯誤、逾時都 throws，由呼叫端（loadLiveData）allSettled 接住。
 *
 * 逾時用 Promise.race 而非只靠 AbortSignal：fetch 即使忽略 signal 也不理，
 * race 保證逾時必定 reject（測試可注入永不 resolve 的 fake fetch 驗證）。
 * abort 仍照常發——真實 fetch 會因此中斷連線，不浪費頻寬。
 *
 * cache: 'no-store' 繞過瀏覽器 HTTP cache（raw.githubusercontent 送
 * max-age=300），確保每次 app 啟動拿到的都是 master 最新 bake。
 *
 * @param {string} url
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs] 逾時毫秒（預設 LIVE_TIMEOUT_MS）
 * @param {typeof fetch} [opts.fetchImpl] 注入的 fetch（測試用）
 * @returns {Promise<object>} parsed JSON
 */
export async function fetchJsonWithTimeout(url, { timeoutMs = LIVE_TIMEOUT_MS, fetchImpl } = {}) {
  const f = fetchImpl || globalThis.fetch
  if (typeof f !== 'function') throw new Error('fetch unavailable')
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null
  let timer = null
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      if (ctrl) ctrl.abort()
      reject(Object.assign(new Error(`timeout after ${timeoutMs}ms`), { name: 'TimeoutError' }))
    }, timeoutMs)
  })
  try {
    const init = { signal: ctrl ? ctrl.signal : undefined, cache: 'no-store' }
    const res = await Promise.race([f(url, init), timeout])
    if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : '?'}`)
    return await res.json()
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * #135 bootstrap：並行 fetch master 上的 mvm.json + costco-history.json。
 * 永不 throws（Promise.allSettled + shape 驗證）；成功填 slot，失敗留 null。
 * 冪等：多次呼叫只是重 fetch，不會累加狀態。
 *
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs] 單一 fetch 逾時（預設 6000）
 * @param {typeof fetch} [opts.fetchImpl] 注入的 fetch（測試用）
 * @param {string} [opts.mvmUrl] mvm.json URL（測試用）
 * @param {string} [opts.historyUrl] costco-history URL（測試用）
 * @returns {Promise<{mvm: object|null, history: object|null, status: string}>}
 */
export async function loadLiveData({
  timeoutMs = LIVE_TIMEOUT_MS,
  fetchImpl,
  mvmUrl = LIVE_BASE + LIVE_PATHS.mvm,
  historyUrl = LIVE_BASE + LIVE_PATHS.history,
} = {}) {
  liveStatus.value = 'loading'
  const [mvmRes, histRes] = await Promise.allSettled([
    fetchJsonWithTimeout(mvmUrl, { timeoutMs, fetchImpl }),
    fetchJsonWithTimeout(historyUrl, { timeoutMs, fetchImpl }),
  ])
  // Shape 驗證：200 + 垃圾（無 tabs/items 陣列）不寫入 slot，避免汙染目錄。
  const mvm =
    mvmRes.status === 'fulfilled' &&
    mvmRes.value &&
    typeof mvmRes.value === 'object' &&
    Array.isArray(mvmRes.value.tabs)
      ? mvmRes.value
      : null
  const hist =
    histRes.status === 'fulfilled' &&
    histRes.value &&
    typeof histRes.value === 'object' &&
    Array.isArray(histRes.value.items)
      ? histRes.value
      : null
  liveMvm.value = mvm
  liveHistory.value = hist
  liveStatus.value = mvm || hist ? 'live' : 'fallback'
  return { mvm, history: hist, status: liveStatus.value }
}

/**
 * Live-first 來源解析（#135）：slot 有值 → 用 live payload；否則回落 bundled。
 * loadLiveData 已做 shape 驗證，這裡只防 slot 被外部塞進非預期的值（gate 19：
 * 任何輸入都不炸）。回傳的物件 identity 同時是消費者 memo 的失效鍵——
 * bundled 與 live 是不同物件，換來源時 memo 必須重建。
 *
 * @param {object} fallback bundled import（build-time）
 * @returns {object} live payload 或 fallback
 */
export function resolveMvmSource(fallback) {
  const v = liveMvm.value
  return v && typeof v === 'object' && Array.isArray(v.tabs) ? v : fallback
}

/**
 * Live-first 來源解析（costco-history 版）——見 resolveMvmSource。
 * @param {object} fallback bundled import（build-time）
 * @returns {object} live payload 或 fallback
 */
export function resolveHistorySource(fallback) {
  const v = liveHistory.value
  return v && typeof v === 'object' && Array.isArray(v.items) ? v : fallback
}
