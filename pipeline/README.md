# pipeline/ — spec index（開發流程 SSOT）

> 維護者：Orchestrator。狀態判準：`merged` = master 有引用該 issue 的 commit
> （或 issue 以 merge commit 關閉）；`reference doc` = 橫向護欄文件、不綁單一 issue。
> 新增 spec 時手動重建此索引（issue #74）。

| Issue | Spec | 狀態 | Spec 日期 |
|---|---|---|---|
| #12 | refresh-guard.md | merged | 2026-11-22 |
| #21 | ui-token-system.md | merged | 2026-11-22 |
| #22 | a11y-touch.md | merged | 2026-11-22 |
| #23 | b5-live-fold.md | merged | 2026-11-22 |
| #24 | watchlist-relabel.md | merged | 2026-11-15 |
| #25 | costco-twd-skeleton.md | merged | 2026-11-16 |
| #29 | touch-action.md | merged | 2026-11-15 |
| #35 | costco-mvm-scraper-v2.md | merged | 2026-11-16 |
| #35（Tier A） | tier-a-costco-detectchange.md | merged | 2026-11-18 |
| #35（Tier B） | tier-b-mvm-vision.md | merged | 2026-11-19 |
| #38 | design-anti-slop-gates.md | reference doc | 2026-11-17 |
| #40 | svg-icons.md | merged | 2026-11-17 |
| #45/#49 | mvm-catalog-mockup.md | merged | 2026-11-19 |

## 備註

- `issue-23-touch-action.md` 已於 #71 刪除：它是 touch-action.md 的舊稿，
  `.chip` selector 假設錯誤（該 class 不存在），內容被 touch-action.md 完全取代。
- Gate 分層（Floor / Reflex / Finish / Ledger）見 design-anti-slop-gates.md。
- 本地一鍵驗證見 `scripts/verify.sh`（#70）；簡體字掃描見 #73
  （`scripts/check_simplified.py`，CI 阻斷 job）。