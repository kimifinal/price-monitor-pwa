# Spec: 全站「追測」反應式 store + 卡片一致性 + 取消 Snackbar (issue #82)

## 1. 背景 / 目標
目前追測資料分散：各頁元件各自 `loadWatchlist()`，無共享反應式狀態，造成：
- 卡片（特價/新品/全部）愛心各自為政，追測後「追蹤」頁與「我的」計數**不會即時更新**。
- `NewArrivalCard` 結構與 `MvmMobileProductCard` / `CatalogProductCard` **不一致**。
- 取消追蹤用確認彈窗（要改成**直接取消 + Snackbar 恢復**）。

使用者已確認 D1–D7（見 issue #82）：
- **D1 反應式 Store（SSOT）**：追測資料單一反應式狀態源，全站即時反應。
- **D2 卡片一致性**：`NewArrivalCard` 對齊 `MvmMobileProductCard`。
- **D3 取消動作**：移除確認彈窗，直接取消；加 Snackbar「恢復」（10s 自動消失）。
- **D4 範疇**：`ProductDetail` 也加追測/取消。
- **D5 預設值**：追測時目標價**預設空**（不帶入）。
- **D6 Badge**：導航「追蹤」分頁加數量 badge。
- **D7 Seed**：種子 = `lib/watchlist.js` 的 `DEFAULT_WATCHLIST`。

「跨分頁」指 **SPA 路由間**（特價/新品/追蹤/我的），非瀏覽器分頁 → 模組級反應式 store 即可解。

## 2. 現況（讀自 repo，勿改 SSOT）
- `lib/watchlist.js`：純函式（`loadWatchlist`/`saveWatchlist`/`removeWatch`/`isWatched`/`DEFAULT_WATCHLIST`…）+ localStorage 持久化。**保持其公開 API 不變**（現有測試 mock 它）。
- 各自呼叫 `loadWatchlist()` 的元件：`WatchMobile.vue`、`MeMobile.vue`、`MvmMobileProductCard.vue`、`NewArrivalCard.vue`、`CatalogProductCard.vue`。
- 卡片標準結構（`MvmMobileProductCard`）：`.m-card-top` = `h2`(名) + `button`(心)。

## 3. 反應式 Store（新模塊）
新增 `lib/watchlist-store.js`（Vue composable / 模組級 `ref`）：
- 模組級 `ref([])` 為單一反應式狀態源，初始值來自 `loadWatchlist()`。
- 對外：`isWatched(name)`、`toggleWatch(item)`（加/減 + 持久化）、`removeWatch(id)`、`restoreWatch(item)`（恢復）、`count`（computed）。
- 寫入路徑：變動後呼叫既有 `saveWatchlist`/`removeWatch` 持久化，並同步更新 `ref`。
- 元件改Import此 store（取代各自 `loadWatchlist()`）。
- **硬約束：`lib/watchlist.js` 公開 API 不變**（保護現有測試）。

## 4. 卡片一致性（D2）
`NewArrivalCard` 的 `.na-top` 對齊 `MvmMobileProductCard` 的 `.m-card-top`：
- 名 + 心同構；`tagText` 標籤移到與其他卡一致的位置。
- **愛心按鈕：移除圓形邊框/背景，34x34 純圖示**（使用者確認）。

## 5. 取消 + Snackbar（D3）
- 移除 `WatchMobile` 確認彈窗。
- 取消直接 → 自 store 移除 → Snackbar「已移除 · 恢復」（10s 自動消失）。
- 恢復 → `restoreWatch` → 放回 store（計數即時回填）。

## 6. Gate 硬約束（scripts/verify.sh 會擋）
- **css-token-guard：`.vue` 嚴禁硬編碼 6 位 hex 色** → 用 `var(--m-brand)` 等 CSS 變數。
- **coverage-gate：新邏輯要有測試**（store、snackbar）→ 補 vitest 單元測試。
- **simplified-char-scan：使用者可見文字全繁體**（無簡體）。
- **eslint + sloplint** 要過。
- **不可破壞現有 343 個測試**（vitest-unit gate）。

## 7. 驗收表
| # | 需求 | 驗證 |
|---|---|---|
| A1 | 特價/新品/全部卡愛心反應式同步 | vitest |
| A2 | 追測後「追蹤」頁與「我的」計數即時更新 | vitest |
| A3 | NewArrivalCard 結構對齊 Mvm | vitest source guard |
| A4 | 取消直接 + Snackbar 恢復 | vitest |
| A5 | ProductDetail 追測/取消 | vitest |
| A6 | 導航「追蹤」badge 計數 | vitest |
| A7 | `bash scripts/verify.sh` 全綠（exit 0） | 確定性 gate |
| A8 | 無簡體字 | check_simplified.py |

## 8. 環境
- repo：`~/Projects/price-monitor-pwa`，分支 `feat/watch-reactive-store`。
- node：`export PATH=/opt/homebrew/bin:$PATH`（`/usr/local` node 壞）。
- 單測：`cd frontend && npx vitest run`；全 gate：`bash scripts/verify.sh`。