#!/usr/bin/env python3
"""refresh_mvm.py — #96: MVM 檔期納入每日刷新（免 vision 部分）。

每日（CI cron）或 --write-only 本機執行：
  1. 抓目前檔期 menu（CMS v3 mvm-Menu）→ tab 列表＋優惠期間（AC2 的來源）。
  2. 每檔期 mvm-Body 取 SKU＋品名 → search API 取 price/basePrice。
  3. 只有「驗證到線上優惠價（price<basePrice）」的 SKU 才烘入——賣場限定檔期
     （search API 回 price==basePrice）、缺貨、下架一律不烘＋log，絕不編價。
  4. 烘 data/costco_mvm/{date}_mvm_p4.json ＋ 前端 src/data/mvm.json ＋
     manifest.json（scraped_at 推進＋daily block 記狀態與缺口；tabs[] 不動）。
  5. 抓取全面失敗／menu 空 → 保留現有 artifacts，exit 0（不紅排程）。
  6. corrupt manifest／bake（JSON 解析失敗）→ *** FAIL-SAFE *** warn + exit 0
     （不 crash、不紅排程；明日 cron 自動重試）。
  7. push 失敗 → *** WARN *** + exit 0（履行 workflow「不紅排程」契約；今日
     bake 未落地，明日 cron 重烘重推）。

--write-only 只寫檔不 commit（本機 preview）；預設會 git add＋commit。

用法：python3 scripts/refresh_mvm.py [--write-only]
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

import mvm_daily  # noqa: E402

MVM_DIR = os.path.join(REPO, "data", "costco_mvm")
FRONTEND_BAKE = os.path.join(REPO, "frontend", "src", "data", "mvm.json")
MANIFEST = os.path.join(MVM_DIR, "manifest.json")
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
    baked = sum(r["n"] for r in report.get("replaced", []))
    added = sum(r["n"] for r in report.get("added", []))
    n_repl = len(report.get("replaced", []))
    n_added = len(report.get("added", []))
    lines = [
        "chore(mvm)[#96]: 每日刷新 MVM 檔期 → %s" % date_str,
        "",
        "免 vision 部分（CMS v3 menu/body + search API 價格）：%d 檔%d 筆、%d 檔新增%d 筆。"
        % (n_repl, baked, n_added, added),
        "缺口：賣場限定檔期與無價格/下架 SKU 不烘（見 manifest daily.gaps）。",
    ]
    if report.get("unresolved"):
        lines.append("未解析（保留舊 bake）：%s。" % (
            "、".join(str(u["tab_id"]) for u in report["unresolved"]),))
    return "\n".join(lines)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--write-only", action="store_true",
                    help="只寫 artifacts，不 commit（本機 preview）")
    args = ap.parse_args()

    os.makedirs(MVM_DIR, exist_ok=True)
    try:
        manifest = _load(MANIFEST)
        prev_bake = None
        if os.path.exists(FRONTEND_BAKE):
            prev_bake = _load(FRONTEND_BAKE)
        result, report = mvm_daily.refresh(manifest, prev_bake, mvm_daily.http_get_json,
                                           _today(), delay=0.15)
    except Exception as exc:
        # #96 MF-3: corrupt manifest／bake（JSON 解析失敗、型別不對）→ fail-safe：
        # loudly warn、不 crash、exit 0（不紅排程；明日 cron 自動重試）。
        print("[refresh_mvm] *** FAIL-SAFE *** 刷新程序異常（%s）— 保留現有 artifacts，exit 0" % exc,
              file=sys.stderr)
        return 0
    if result is None:
        print("[refresh_mvm] %s — 保留現有 artifacts，不 commit" % report.get("abort", "?"))
        return 0

    bake, new_manifest = result["bake"], result["manifest"]
    date_str = new_manifest["scraped_at"]

    _write(os.path.join(MVM_DIR, "%s_mvm_p4.json" % date_str), bake)
    _write(FRONTEND_BAKE, bake)
    _write(MANIFEST, new_manifest)

    print("[refresh_mvm] %s" % _commit_msg(date_str, report))
    if report.get("skipped"):
        for s in report["skipped"][:20]:
            print("    skip %s sku %s：%s" % (s["tab_id"], s["sku"], s["reason"]))
        if len(report["skipped"]) > 20:
            print("    ...共 %d 筆未烘" % len(report["skipped"]))

    if args.write_only:
        print("[refresh_mvm] write-only — 未 commit")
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
        print("[refresh_mvm] 無變更 — 不 commit")
        return 0
    msg_path = os.path.join(tempfile.gettempdir(), "mvm_commit_msg.txt")
    with open(msg_path, "w", encoding="utf-8") as f:
        f.write(_commit_msg(date_str, report))
    _run_git("commit", "-F", msg_path)
    push = subprocess.run([GIT_BIN, "push"], cwd=REPO, capture_output=True, text=True)
    if push.returncode != 0:
        # #96 MF-3: workflow 契約「任何失敗 → 保留 artifacts + exit 0（不紅排程）」
        # — push 失敗＝今日 bake 未落地，在此 loudly warn（明日 cron 重烘重推）。
        print("[refresh_mvm] *** WARN *** push 失敗 — 今日 bake 未落地（明日 cron 重烘重推）：\n%s"
              % push.stderr, file=sys.stderr)
        return 0
    print("[refresh_mvm] committed + pushed")
    return 0


if __name__ == "__main__":
    sys.exit(main())