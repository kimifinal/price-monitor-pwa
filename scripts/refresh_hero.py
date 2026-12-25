#!/usr/bin/env python3
"""refresh_hero.py — #137: Hero 活動頁納入每日刷新（並列 MVM 檔期系統）。

每日（CI cron）或 --write-only 本機執行：
  1. 抓首頁 SSR → 發現 /c/Hero_* 活動頁連結（去重）。
  2. 每頁：標題＋SKU＋期間（站-wide banner 區域＝文件順序第一個匹配）；
     無可解析期間 → 不烘＋記 log（資格規則，防誤收常設頁）。
  3. 逐 SKU search API 驗證 price<basePrice（0.15s delay）——只有驗證到的
     優惠才烘入；無優惠/缺貨/下架/查詢失敗 → 不烘＋記 gap，絕不編價。
  4. 烘 mvm.json 的 top-level `campaigns[]` 區塊（**不進 tabs[]**，現有 MVM
     消費者零差異）＋ data/costco_mvm/{date}_hero.json 快照（audit：baked/
     gaps/abort 原因）。manifest.json 不同步——hero 無偵測基準需求（發現靠
     首頁、每日全抓），缺口記快照＋commit message。
  5. 首頁失敗/無 Hero 連結/全失敗 → 保留現有 artifacts，exit 0（不紅排程，
     #131 PageGoneError 哲學；單頁 404＝撤頁移除、瞬時失敗保留舊 entry）。
  6. corrupt bake（JSON 解析失敗）→ *** FAIL-SAFE *** warn + exit 0
     （不 crash、不紅排程；明日 cron 自動重試）。
  7. push 失敗 → *** WARN *** + exit 0（履行 workflow「不紅排程」契約）。

--write-only 只寫檔不 commit（本機 preview）；預設會 git add＋commit。
注意：本腳本不改寫 source_date（MVM pipeline／refresh_mvm 持有）。

用法：python3 scripts/refresh_hero.py [--write-only]
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
from datetime import datetime, timezone

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "backend"))  # noqa: E402  (path setup must precede import)

import hero_campaigns  # noqa: E402
import mvm_daily  # noqa: E402  (共用 http_get_json／SEARCH_URL 價格驗證契約)

MVM_DIR = os.path.join(REPO, "data", "costco_mvm")
FRONTEND_BAKE = os.path.join(REPO, "frontend", "src", "data", "mvm.json")
GIT_BIN = os.environ.get("GIT_BIN", "git")


def _run_git(*args: str) -> None:
    env = dict(os.environ, GIT_CONFIG_SYSTEM="/dev/null")
    subprocess.run([GIT_BIN, *args], cwd=REPO, check=True, env=env)


def _today() -> str:
    # UTC date — matches the workflow's `date -u +%F` convention.
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _load(path: str):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _write(path: str, data) -> None:
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print("  wrote %s" % path)


def _commit_msg(date_str: str, report: dict) -> str:
    n_baked = len(report.get("baked", []))
    n_products = sum(b["n"] for b in report.get("baked", []))
    n_gaps = len(report.get("gaps", []))
    lines = [
        "chore(hero)[#137]: 每日刷新 Hero 活動 → %s" % date_str,
        "",
        "首頁發現 %d 頁、烘入 %d 檔 %d 筆（僅 search API 驗證 price<basePrice）。"
        % (len(report.get("discovered", [])), n_baked, n_products),
        "缺口：%d 筆 SKU 無驗證優惠/缺貨/下架不烘（見 data/costco_mvm/%s_hero.json）。"
        % (n_gaps, date_str),
    ]
    for key, label in (("no_period", "無期間"), ("expired", "已過期"),
                       ("no_deals", "無驗證優惠"), ("no_skus", "無 SKU")):
        if report.get(key):
            lines.append("%s不烘：%s。" % (label, "、".join(
                str(e["tab_id"]) for e in report[key])))
    if report.get("kept_unresolved"):
        lines.append("未解析（保留舊 entry）：%s。" % ("、".join(
            str(t) for t in report["kept_unresolved"])))
    if report.get("removed_gone"):
        lines.append("撤頁移除（404）：%s。" % ("、".join(
            str(t) for t in report["removed_gone"])))
    return "\n".join(lines)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--write-only", action="store_true",
                    help="只寫 artifacts，不 commit（本機 preview）")
    args = ap.parse_args()

    os.makedirs(MVM_DIR, exist_ok=True)
    date_str = _today()
    try:
        prev_bake = None
        if os.path.exists(FRONTEND_BAKE):
            prev_bake = _load(FRONTEND_BAKE)
        result, report = hero_campaigns.refresh(
            prev_bake, mvm_daily.http_get_json, hero_campaigns.http_get_text,
            date_str, delay=0.15)
    except Exception as exc:
        # #131 哲學：corrupt bake（JSON 解析失敗、型別不對）→ fail-safe：
        # loudly warn、不 crash、exit 0（不紅排程；明日 cron 自動重試）。
        print("[refresh_hero] *** FAIL-SAFE *** 刷新程序異常（%s）— 保留現有 artifacts，exit 0" % exc,
              file=sys.stderr)
        return 0
    if result is None:
        print("[refresh_hero] %s — 保留現有 artifacts，不 commit" % report.get("abort", "?"))
        return 0

    bake = result["bake"]
    _write(os.path.join(MVM_DIR, "%s_hero.json" % date_str),
           {"crawled_at": date_str, "source": "hero",
            "campaigns": bake.get("campaigns") or [], "report": report})
    _write(FRONTEND_BAKE, bake)

    print("[refresh_hero] %s" % _commit_msg(date_str, report))
    if report.get("gaps"):
        for g in report["gaps"][:20]:
            print("    gap %s sku %s：%s" % (g["tab_id"], g["sku"], g["reason"]))
        if len(report["gaps"]) > 20:
            print("    ...共 %d 筆未烘" % len(report["gaps"]))

    if args.write_only:
        print("[refresh_hero] write-only — 未 commit")
        return 0

    # 只在尚未設定 identity 時補預設值（CI 已先設 github-actions[bot]，不覆寫）。
    ident = subprocess.run([GIT_BIN, "config", "user.email"], cwd=REPO,
                           capture_output=True, text=True)
    if ident.returncode != 0 or not ident.stdout.strip():
        _run_git("config", "user.email", "261022868+hermes-agent@users.noreply.github.com")
        _run_git("config", "user.name", "hermes-agent")
    _run_git("add", "-A", "--", "data/costco_mvm",
             os.path.relpath(FRONTEND_BAKE, REPO))
    diff = subprocess.run([GIT_BIN, "diff", "--cached", "--quiet"], cwd=REPO)
    if diff.returncode == 0:
        print("[refresh_hero] 無變更 — 不 commit")
        return 0
    msg_path = os.path.join(tempfile.gettempdir(), "hero_commit_msg.txt")
    with open(msg_path, "w", encoding="utf-8") as f:
        f.write(_commit_msg(date_str, report))
    _run_git("commit", "-F", msg_path)
    push = subprocess.run([GIT_BIN, "push"], cwd=REPO, capture_output=True, text=True)
    if push.returncode != 0:
        # workflow 契約「任何失敗 → 保留 artifacts + exit 0（不紅排程）」
        # — push 失敗＝今日 bake 未落地，在此 loudly warn（明日 cron 重烘重推）。
        print("[refresh_hero] *** WARN *** push 失敗 — 今日 bake 未落地（明日 cron 重烘重推）：\n%s"
              % push.stderr, file=sys.stderr)
        return 0
    print("[refresh_hero] committed + pushed")
    return 0


if __name__ == "__main__":
    sys.exit(main())