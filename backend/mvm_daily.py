"""mvm_daily — #96: fold the MVM 檔期 into the daily refresh (bake, no vision).

實測 2026-12-19（curl，證據見 #96 / PR）：
  * CMS v3 API（/rest/v3/taiwan/cms/pages?pageType=ContentPage&pageLabelOrId={tab}）
    對每個 ContentPage 檔期頁回 HTTP 200 JSON（fy27p4-mvm2-cyberland 已回 404）：
    `mvm-Menu` placement＝全站一致的目前檔期 menu（href /content/{tab_id}＋標籤
    含優惠期間，相對／絕對路徑各出現一次），`mvm-Body`＝產品錨點（/p/{sku}＋
    img alt 品名）。2026-11-17 mvm_vision 註解「公開 API 一律 AccessDenied」
    已過時——結構性介面現在可讀。
  * search API（/rest/v2/taiwan/products/search?query={sku}）對線上檔期 SKU 回
    price/basePrice：151524 → 969/1289（＝2026-11-16 vision 烘得的原價／優惠
    價），折扣期間 11/30~12/20 與 menu 一致 → 線上檔期價格免 vision 可取。
  * 缺口（誠實標明，嚴禁編造價格）：
      - 賣場限定檔期（fy27p4-mvm2-weekday）：search API 回 price==basePrice
        （489/489、459/459…），賣場優惠價只有 vision 抽得到 → 本模組不烘該
        檔期，保留舊 bake 並在 manifest daily block 記 gap。
      - 部分檔期 SKU search API 無價格（price/basePrice null＝缺貨、或查無此
        SKU＝下架）→ 不烘＋逐筆 log，絕不以假價補位。
  * #131（2026-12-25 實測）：官網把 blackfriday／cyberland 的「敬請期待」佔位頁
    撤了（CMS API 回確定性 404）、menu 也不再列 → 舊 bake 的這兩個 0 筆 tab 變成
    幽靈（無日期＝前端 isPeriodExpired 永不過期，仍佔 OPEN chip）。修法：refresh()
    收集撤頁證據——manifest 追蹤 tab（cyberland）在遍歷階段即由 PageGoneError 得知
    404；「不在 menu、manifest 未追蹤」的 prev-bake tab（黑色購物週——2026-11-16
    偵測基準從未收錄它）另行探測其 CMS 頁。確定性 404 → 標 removed:true（前端
    activePeriods 排除）；200 或仍在 menu → 解除；瞬時錯誤一律不標也不解除
    （沿用 failed→kept 原則）。manifest daily.removed 誠實記錄。

Pure stdlib. parse/merge/decide are PURE functions over parsed dicts/HTML — all
network goes through the injected `fetch_json(url) -> dict` callable, so the
tests run against a fake and never open a socket.
"""
from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.request

from mvm_detect import tab_id_from_url

CMS_PAGE_URL = (
    "https://www.costco.com.tw/rest/v3/taiwan/cms/pages"
    "?pageType=ContentPage&pageLabelOrId={tab_id}&lang=zh_TW&curr=TWD"
)
SEARCH_URL = (
    "https://www.costco.com.tw/rest/v2/taiwan/products/search"
    "?fields=FULL&query={sku}&pageSize=48&currentPage=0&lang=zh_TW&curr=TWD"
)
CONTENT_URL = "https://www.costco.com.tw/content/{tab_id}"
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)

# The manifest `method` field after a daily refresh — states exactly what is and
# is NOT machine-verifiable, so no reader has to trust an old comment.
DAILY_METHOD = (
    "CMS v3 API (mvm-Menu 檔期 menu + mvm-Body 產品錨點) + search API "
    "(price/basePrice 線上優惠價) — #96 每日刷新；賣場限定檔期價格仍需 vision "
    "手動烘（search API 對其只回 price==basePrice），缺口見 daily.gaps"
)


# --------------------------------------------------------------------------
# network (the only impure half; tests inject their own fetch_json)
# --------------------------------------------------------------------------
class PageGoneError(RuntimeError):
    """#131: the CMS page answered a DETERMINISTIC HTTP 404 — 官方撤頁.

    A RuntimeError subclass so every existing `except Exception` handler keeps
    working unchanged; the distinct TYPE is what lets refresh() tell 撤頁 (safe
    to mark a tab `removed`) from transient noise. Only 404 qualifies: 403/429
    are access / rate-limit states, not evidence the page is gone, and network /
    5xx / parse failures are wobble — none of them may ever mark a tab.
    """


def http_get_json(url: str, timeout: float = 15, retries: int = 3, delay: float = 0.6):
    """GET url → parsed JSON. 4xx is deterministic (no retry); 5xx / network /
    parse failures retry with backoff. Raises RuntimeError after the last try —
    a 404 raises PageGoneError (#131), a RuntimeError subclass."""
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            if exc.code == 404:  # #131: definitive 撤頁 signal — no retry
                raise PageGoneError("GET %s → HTTP 404" % url) from exc
            if 400 <= exc.code < 500:  # deterministic — retrying cannot help
                raise RuntimeError("GET %s → HTTP %d" % (url, exc.code)) from exc
            last = exc
        except Exception as exc:  # URLError, timeout, JSONDecodeError, socket…
            last = exc
        if attempt < retries - 1:
            time.sleep(delay * (attempt + 1))
    raise RuntimeError("GET %s failed after %d attempts: %s" % (url, retries, last))


# --------------------------------------------------------------------------
# CMS page parsing (pure — take the parsed page JSON, touch no network)
# --------------------------------------------------------------------------
def _placement_html(page, name):
    """page_composer → the `name` placement's HTML string, or ''."""
    try:
        for row in page.get("page_composer", []):
            r = row.get("row") or {}
            if r.get("placement_name") != name:
                continue
            html = (r["row_composer"][0]["html_render_component_block"]
                    ["html_render_component_ref"][0]["html"])
            return html if isinstance(html, str) else ""
    except (KeyError, IndexError, TypeError, AttributeError):
        pass
    return ""


def _strip_tags(text):
    return re.sub(r"<[^>]+>", "", str(text or "")).strip()


_LABEL_PERIOD_RE = re.compile(r"(\d{4}-\d{2}-\d{2})\s*[~～]\s*(\d{1,2}/\d{1,2})")
_MENU_ANCHOR_RE = re.compile(r'<a href="([^"]*)"[^>]*>(.*?)</a>', re.S)
_BODY_ANCHOR_RE = re.compile(
    r'<a href="(?:https://www\.costco\.com\.tw)?/p/(\d+)">\s*<img[^>]*alt="([^"]*)"')


def parse_menu(page):
    """mvm-Menu → [{tab_id, label, period}] in menu order, deduped.

    The menu ships each entry twice (a relative and an absolute href); dedupe
    by tab_id. Non-content hrefs (nav / logo) are ignored. A label without a
    parseable period (e.g. 敬請期待) keeps its whole text as `label`."""
    html = _placement_html(page, "mvm-Menu")
    if not html:
        return []
    out, seen = [], set()
    for href, text in _MENU_ANCHOR_RE.findall(html):
        if "/content/" not in href:
            continue
        tid = tab_id_from_url(href)
        if not tid or tid in seen:
            continue
        label_text = _strip_tags(text)
        m = _LABEL_PERIOD_RE.search(label_text)
        if m:
            label = label_text[: m.start()].strip()
            period = "%s ~ %s" % (m.group(1), m.group(2))
        else:
            label, period = label_text, ""
        seen.add(tid)
        out.append({"tab_id": tid, "label": label, "period": period})
    return out


def parse_body(page):
    """mvm-Body → [{sku, name}] in page order, deduped by sku.

    The anchors are `<a href="…/p/{sku}"><img alt="{品名}">` — the sku and the
    product name come from the CMS page itself, never from a price field."""
    html = _placement_html(page, "mvm-Body")
    if not html:
        return []
    out, seen = [], set()
    for sku, name in _BODY_ANCHOR_RE.findall(html):
        if sku in seen:
            continue
        seen.add(sku)
        out.append({"sku": sku, "name": _strip_tags(name)})
    return out


# --------------------------------------------------------------------------
# per-sku decision + merge (pure)
# --------------------------------------------------------------------------
def _price_value(node):
    """A search-API price node ({'value': 969.0, …} or a bare number) → float|None."""
    if isinstance(node, dict):
        node = node.get("value")
    if isinstance(node, bool) or node is None:
        return None
    if isinstance(node, (int, float)):
        return float(node)
    if isinstance(node, str):
        try:
            return float(node)
        except ValueError:
            return None
    return None


def decide_product(item, product):
    """(body item, search product|None) → (action, detail).

    'bake'  = 線上優惠價可烘（detail 為 product record dict）。
    'skip'  = 不烘（detail 為 log 原因）：查無此 SKU／無價格（缺貨）／無線上優惠。
    抓取異常的 'failed' 由 caller 標記（fetch exception），不經此函式。
    """
    if not isinstance(product, dict):
        return "skip", "search API 查無此 SKU（下架？）"
    price = _price_value(product.get("price"))
    base = _price_value(product.get("basePrice"))
    if price is None or base is None:
        return "skip", "無價格（price/basePrice 為 null——缺貨？）"
    if base <= 0:
        return "skip", "basePrice 無效"
    if price >= base:
        return "skip", "無線上優惠（price==basePrice=%g）" % base
    orig, promo = int(round(base)), int(round(price))
    return "bake", {
        "sku": int(item["sku"]),
        "name": item.get("name") or "",
        "orig": orig,
        "promo": promo,
        "discount": orig - promo,
    }


def _find_product(resp, sku):
    """search API response → the product whose code == sku, or None."""
    for p in (resp or {}).get("products") or []:
        if isinstance(p, dict) and str(p.get("code")) == str(sku):
            return p
    return None


def merge_bake(prev_tabs, live_menu, tab_results):
    """Merge today's live menu + per-sku decisions into the previous bake.

    prev_tabs:   previous mvm.json tabs list (dicts; may be empty).
    live_menu:   parse_menu output — the 檔期 that are live TODAY.
    tab_results: {tab_id: {"decisions": [(item, action, detail)], "failed": bool}}.

    規則（誠實優先）：
      * 抓取異常（failed：頁面／錨點／search 失敗）→ 保留舊 bake＋記 unresolved
        （不因網路抖動縮水，明日重試）。
      * ≥1 筆驗證線上優惠價 → 替換 products：價格來自 search API；cat／name 依
        sku 由舊 bake 帶入（舊 cat 為 vision 歸類，沿用；新 sku 無 cat＝誠實缺，
        記 no_cat）；label／period 以 menu 為準；n_products＝烘入數。
      * 0 筆驗證（賣場限定／全缺貨）→ 保留舊 bake＋記 kept；新檔期 0 驗證 →
        加 products=[]＋note（絕不以 empty 陣列覆寫舊檔）。
      * 不在 menu 的檔期 → 原樣保留（歷史）。

    Returns (tabs, report); report keys: replaced / kept / unresolved / added /
    added_empty / skipped / no_cat / menu.
    """
    report = {"replaced": [], "kept": [], "unresolved": [], "added": [],
              "added_empty": [], "skipped": [], "no_cat": []}
    tabs = [dict(t) for t in (prev_tabs or []) if isinstance(t, dict)]
    by_id = {t.get("tab_id"): t for t in tabs}
    for e in live_menu:
        tid = e.get("tab_id")
        res = tab_results.get(tid) or {}
        decisions = res.get("decisions") or []
        old = by_id.get(tid)
        baked, skipped = [], []
        for item, action, detail in decisions:
            if action == "bake":
                baked.append(detail)
            else:
                skipped.append({"tab_id": tid, "sku": item.get("sku"), "reason": detail})
        report["skipped"].extend(skipped)
        if res.get("failed"):
            report["unresolved"].append({"tab_id": tid, "n": len(decisions)})
            continue
        if not baked:
            if old is not None:
                report["kept"].append({"tab_id": tid, "n_skipped": len(skipped)})
            else:
                new_tab = {
                    "tab_id": tid,
                    "label": e.get("label") or "",
                    "period": e.get("period") or "",
                    "url": CONTENT_URL.format(tab_id=tid),
                    "description": "",
                    "n_products": 0,
                    "products": [],
                    "note": "檔期價格無法經公開 API 驗證（賣場限定或全缺貨），待 vision 手動烘",
                }
                tabs.append(new_tab)
                by_id[tid] = new_tab
                report["added_empty"].append(tid)
            continue
        old_by_sku = {}
        if old is not None:
            for p in old.get("products") or []:
                if isinstance(p, dict) and p.get("sku") is not None:
                    old_by_sku.setdefault(str(p["sku"]), p)  # 舊 bake 有重複 sku：取第一筆
        products = []
        for rec in baked:
            prod = {  # key order matches the existing baked file (diff-friendly)
                "name": rec["name"],
                "sku": rec["sku"],
                "orig": rec["orig"],
                "promo": rec["promo"],
                "discount": rec["discount"],
            }
            oldp = old_by_sku.get(str(rec["sku"]))
            if not prod["name"] and oldp and oldp.get("name"):
                prod["name"] = oldp["name"]  # body alt 空 → 沿用舊名（真實資料）
            if oldp and oldp.get("cat"):
                prod["cat"] = oldp["cat"]
            else:
                report["no_cat"].append(rec["sku"])
            products.append(prod)
        if old is not None:
            old["products"] = products
            old["n_products"] = len(products)
            if e.get("label"):
                old["label"] = e["label"]
            if e.get("period"):
                old["period"] = e["period"]
            report["replaced"].append(
                {"tab_id": tid, "n": len(products), "n_skipped": len(skipped)})
        else:
            new_tab = {
                "tab_id": tid,
                "label": e.get("label") or "",
                "period": e.get("period") or "",
                "url": CONTENT_URL.format(tab_id=tid),
                "description": "",
                "n_products": len(products),
                "products": products,
            }
            tabs.append(new_tab)
            by_id[tid] = new_tab
            report["added"].append({"tab_id": tid, "n": len(products)})
    return tabs, report


def apply_removed_marks(tabs, page_gone, page_up, menu_ids):
    """#131: fold official page-removal evidence into the bake's tabs (pure).

    規則（誠實優先）：
      * page_gone（本輪確定性 404＝官方撤頁）且不在 live menu → removed: true。
        menu 仍在列＝官網主張該檔期進行中，比單一頁面 404 更強，故 menu 優先、
        不標記（避免 CDN 單頁不一致誤殺）。
      * page_up（本輪 200）或仍在 menu → 清除舊標記（檔期回來了／根本沒撤）。
      * 本輪無證據（瞬時失敗、該 tab 未被抓取）→ 前一次 bake 的狀態原樣保留
        （failed→kept：抖動既不標記也不解除，絕不因網路問題改寫事實）。

    回傳本輪 bake 中所有帶 removed: true 的 tab_id 清單（給 manifest daily）。
    """
    for t in tabs:
        tid = t.get("tab_id") if isinstance(t, dict) else None
        if not tid:
            continue
        if tid in menu_ids:
            t.pop("removed", None)  # 官網 menu 仍列它＝活著，解除任何舊標記
        elif tid in page_gone:
            t["removed"] = True
        elif tid in page_up:
            t.pop("removed", None)  # 頁面恢復 200 → 解除標記
        # else: 無證據 → 保留 prev bake 自帶的標記狀態（不動）
    return [t.get("tab_id") for t in tabs
            if isinstance(t, dict) and t.get("removed")]


# --------------------------------------------------------------------------
# manifest advance (pure)
# --------------------------------------------------------------------------
def update_manifest(manifest, today, report, live_menu):
    """New manifest: tabs[] is the DETECTION baseline (mvm_detect) and stays
    untouched; scraped_at/method advance and a `daily` block records this
    refresh's per-檔期 status + the honest gaps (+ #131 removed 撤頁清單)."""
    out = dict(manifest or {})
    out["scraped_at"] = today
    out["method"] = DAILY_METHOD
    status = {}
    for r in report.get("replaced", []):
        status[r["tab_id"]] = ("baked", r["n"], r.get("n_skipped", 0))
    for r in report.get("added", []):
        status[r["tab_id"]] = ("added", r["n"], 0)
    for r in report.get("kept", []):
        status[r["tab_id"]] = ("kept", 0, r.get("n_skipped", 0))
    for r in report.get("unresolved", []):
        status[r["tab_id"]] = ("unresolved", 0, r.get("n", 0))
    for tid in report.get("added_empty", []):
        status[tid] = ("added-empty", 0, 0)
    live_tabs = []
    for e in live_menu:
        tid = e.get("tab_id")
        st = status.get(tid, ("unknown", 0, 0))
        live_tabs.append({
            "tab_id": tid,
            "label": e.get("label") or "",
            "period": e.get("period") or "",
            "status": st[0],
            "n_baked": st[1],
            "n_skipped": st[2],
        })
    gaps = []
    for s in report.get("skipped", []):
        gaps.append("%s sku %s：%s" % (s["tab_id"], s["sku"], s["reason"]))
    for r in report.get("unresolved", []):
        gaps.append("%s：抓取異常 %d 筆——保留舊 bake（明日重試）" % (r["tab_id"], r.get("n", 0)))
    out["daily"] = {
        "last_refresh": today,
        "live_tabs": live_tabs,
        "gaps": gaps,
        # #131: 本輪 bake 中標記 removed 的檔期（官網 CMS 頁確定性 404＝撤頁）。
        # 誠實記錄：讓「檔案還在、官網已撤」的差異無所遁形，前端據此排除幽靈 tab。
        "removed": list(report.get("removed") or []),
        "note": ("tabs[] 為 2026-11-16 偵測基準（mvm_detect 用），不隨每日刷新改動；"
                 "daily block 記錄目前檔期狀態與缺口。賣場限定檔期價格需 vision 手動烘。"),
    }
    return out


# --------------------------------------------------------------------------
# orchestrator (the only place that wires network + parsing together)
# --------------------------------------------------------------------------
def refresh(manifest, prev_bake, fetch_json, today, delay=0.15):
    """Full daily pipeline. `fetch_json(url) -> dict` is injected (tests pass a
    fake). Returns (result, report); result is None when we must ABORT and keep
    the existing artifacts (every CMS page failed, or the menu is empty).

    result = {"bake": new mvm.json dict, "manifest": new manifest.json dict}.
    """
    report = {}
    page_gone = set()  # #131: tab_ids whose CMS page answered a DETERMINISTIC 404
    page_up = set()    # #131: tab_ids whose page answered 200 THIS run (liveness)
    pages, menu, seen = {}, [], set()
    menu_ok = False
    for t in (manifest or {}).get("tabs") or []:
        tid = t.get("tab_id") if isinstance(t, dict) else None
        if not tid:
            continue
        try:
            page = fetch_json(CMS_PAGE_URL.format(tab_id=tid))
            menu_ok = True
            page_up.add(tid)
        except PageGoneError:
            # #131: deterministic 404 = official page removal — record it (the
            # bake marks the tab removed below); transient errors stay silent.
            page_gone.add(tid)
            page = None
        except Exception:
            page = None
        if isinstance(page, dict):
            pages[tid] = page
            for e in parse_menu(page):
                if e["tab_id"] not in seen:
                    seen.add(e["tab_id"])
                    menu.append(e)
        if delay:
            time.sleep(delay)
    if not menu_ok:
        return None, {"abort": "所有 CMS 檔期頁抓取失敗——保留舊 artifacts"}
    if not menu:
        return None, {"abort": "CMS menu 為空（無目前檔期？）——保留舊 artifacts"}

    # #131: prev-bake tabs the menu no longer lists and the manifest does not
    # track (blackfriday — the 2026-11-16 detection baseline never recorded it —
    # is the known case). Probe their CMS pages: a deterministic 404 is the only
    # removal evidence for an untracked tab; wobble marks nothing.
    tracked = {t.get("tab_id") for t in (manifest or {}).get("tabs") or [] if isinstance(t, dict)}
    menu_ids = {e["tab_id"] for e in menu}
    for pt in (prev_bake or {}).get("tabs") or []:
        tid = pt.get("tab_id") if isinstance(pt, dict) else None
        if not tid or tid in menu_ids or tid in tracked or tid in page_gone:
            continue
        try:
            fetch_json(CMS_PAGE_URL.format(tab_id=tid))
            page_up.add(tid)  # 200: page is up — clears any stale removed mark
        except PageGoneError:
            page_gone.add(tid)
        except Exception:
            pass  # transient — never mark on wobble
        if delay:
            time.sleep(delay)
    tab_results = {}
    for e in menu:
        tid = e["tab_id"]
        page = pages.get(tid)
        if page is None:  # a menu tab the manifest does not track yet (new 檔期)
            try:
                page = fetch_json(CMS_PAGE_URL.format(tab_id=tid))
                pages[tid] = page
            except Exception:
                page = None
            if delay:
                time.sleep(delay)
        decisions, failed = [], page is None
        if not failed:
            body = parse_body(page)
            if not body:  # 檔期頁無產品錨點——異常，保留舊 bake
                failed = True
            for item in body:
                try:
                    resp = fetch_json(SEARCH_URL.format(sku=item["sku"]))
                    action, detail = decide_product(item, _find_product(resp, item["sku"]))
                except Exception as exc:
                    action, detail = "failed", "search API 抓取異常：%s" % exc
                if delay:
                    time.sleep(delay)
                decisions.append((item, action, detail))
        tab_results[tid] = {"decisions": decisions, "failed": failed}
    tabs, report = merge_bake((prev_bake or {}).get("tabs"), menu, tab_results)
    # #131: official page removals → removed: true on the bake's tabs; the list
    # goes into the manifest daily block so the gap is honest and auditable.
    report["removed"] = apply_removed_marks(tabs, page_gone, page_up, menu_ids)
    new_bake = dict(prev_bake or {})  # preserves the existing key order
    new_bake["tabs"] = tabs
    new_bake["source_date"] = today
    new_manifest = update_manifest(manifest, today, report, menu)
    report["menu"] = [e["tab_id"] for e in menu]
    return {"bake": new_bake, "manifest": new_manifest}, report