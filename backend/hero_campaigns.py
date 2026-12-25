"""hero_campaigns — #137: fold the 官網 Hero 活動頁 into the daily refresh (bake).

實測 2026-12-25（probe，證據見 #137）：
  * 首頁 SSR（~2.3MB）含 /c/Hero_* 活動頁連結（耶誕／跨年／傢俱等 8 頁）。
  * Hero 頁 SSR 含產品錨點（href …/p/{sku}）與 <title>；頁首的站-wide
    announcement banner（sip-announcement-banner，HTML、非 script）帶活動期間
    「12/14~12/27」——耶誕／跨年頁自身沒有頁內期間文字，banner 就是期間證據
    （任務規則「優先在標題/banner 附近找」＝文件順序第一個匹配，banner 在頁首）。
  * search API（與 mvm_daily 同一支）逐 SKU 回 price/basePrice：耶誕 2/8、跨年
    5/8 有真實線上優惠（price<basePrice），與非優惠品混雜 → 必須逐筆驗證，
    嚴禁編價、嚴禁顯示未驗證價。
  * 範圍外（#137 拍板）：CL3/CL7 是 SPA shell（SSR 無產品）、/content/curated-picks
    結構不同——皆不碰。

資格規則（防誤收常設頁）：頁面有可解析期間（M/D~M/D，可帶 Explicit 年）才算
活動頁；無期間 → 不烘＋記 log。期間無年份 → 取「離今天最近」的年份（候選
{Y-1, Y, Y+1}，距離＝今天對 [start, end] 區間的天數，區間內＝0；同分取較早年
＝最近一次發生，過期頁自然以 end<today 出局，不會冒充未來場）。跨年
（end 月日 < start 月日）→ end 年＝start 年+1。

烘入 shape（向後相容）：mvm.json 新增 top-level `campaigns[]` 區塊——**不進
tabs[]**：現有 MVM 消費者（loadMvmCatalog/activePeriods/history/newarrivals）
與前端測試對 tabs 的斷言（mvm.test.js 的 tabs.length、price_types 3 鍵）零影響。
每筆與 tabs 同形（tab_id/label/period/url/n_products/products）＋ `source:"hero"`
標記。前端與 MVM 檔期並列同一 chip 列（Kimi 拍板），isPeriodExpired 自動排除
已結束活動；hero .entries 必帶期間（資格規則保證），無期間幽靈無從存在
（#131 教訓：isPeriodExpired 對無日期檔期回 false）。

Fail-safe（沿用 #131 PageGoneError 哲學，不紅排程）：
  * 首頁失敗／無 Hero 連結 → 保留舊 bake＋記 log（refresh 回 None）。
  * 單頁失敗不影響他頁：瞬時失敗 → 保留該頁舊 entry（unresolved，明日重試）；
    確定性 404 → 移除該 entry（官方撤頁，#131 契約）。
  * 全失敗 → 舊 entries 原樣保留（寫回＝無 diff，不 commit）。
  * 不在今日首頁輪播的舊 entry → 保留（前端依期間排除過期者；不因一次輪播
    變動主動縮水）。

Pure stdlib. parse/resolve/merge are PURE functions — all network goes through
the injected `fetch_json(url) -> dict` / `fetch_text(url) -> str` callables, so
the tests run against a fake and never open a socket.
"""
from __future__ import annotations

import re
import time
import urllib.error
import urllib.request
from datetime import date
from html import unescape

# 重用 mvm_daily 的 HTTP 契約與價格驗證（同一個 honesty contract：只有
# price<basePrice 才烘入；404＝PageGoneError＝撤頁證據，#131）。
from mvm_daily import (
    USER_AGENT,
    PageGoneError,
    SEARCH_URL,
    _find_product,
    decide_product,
)

HOME_URL = "https://www.costco.com.tw/"
HERO_URL = "https://www.costco.com.tw/c/{hero_id}"

# /c/Hero_* 連結（相對/絶対路徑、帶 query 都收；id 大小寫照原頁）。
_HERO_LINK_RE = re.compile(r'href="[^"]*?/c/(Hero_[A-Za-z0-9_]+)')
_TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.S)
# 「| Costco 好市多」後綴的實測變體：直線/全形直線、連字號、有無空白。
_TITLE_SUFFIX_RE = re.compile(r"\s*[|｜\-–—]\s*Costco\s*好市多\s*$")
# 期間：M/D~M/D（半/全角波浪），兩端可帶 explicit 年（站-wide banner 實測為
# 「2026-12-14~12/27」混合格式）；日期內分隔符 dash/slash 皆收。
_PERIOD_RE = re.compile(
    r"(?:(\d{4})\s*[-/])?(\d{1,2})\s*[-/]\s*(\d{1,2})\s*[~～]\s*"
    r"(?:(\d{4})\s*[-/])?(\d{1,2})\s*[-/]\s*(\d{1,2})"
)
# 任務指定的 SKU 抽取 regex（href="…/p/{sku}"）——產品錨點與任何 /p/ 連結都
# 算，逐筆經 search API 驗證，非優惠／缺貨／下架自然被 filtration 掉。
_SKU_HREF_RE = re.compile(r'href="[^"]*?/p/(\d+)"')
# <script>/<style> 內容＝非可見文字：keyword-map 等 script 內也藏期間字串
# （實測每頁 1 筆），不是頁面證據，抽取前 strip。站-wide banner 是 HTML，保留。
_CHROME_RE = re.compile(r"(<script\b.*?</script>|<style\b.*?</style>)", re.S)


# --------------------------------------------------------------------------
# network (HTML 版；契約與 mvm_daily.http_get_json 相同——tests inject fakes)
# --------------------------------------------------------------------------
def http_get_text(url: str, timeout: float = 20, retries: int = 3, delay: float = 0.6):
    """GET url → HTML text. Hero 頁是 SSR HTML（非 JSON），故與 http_get_json
    並存但回字串；4xx deterministic 不重試、5xx/網路/解析失敗 retry with
    backoff、404 → PageGoneError（#131 撤頁契約，RuntimeError subclass 所以
    所有既有 `except Exception` 處理點不用改）。"""
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as exc:
            if exc.code == 404:  # #131: definitive 撤頁 signal — no retry
                raise PageGoneError("GET %s → HTTP 404" % url) from exc
            if 400 <= exc.code < 500:  # deterministic — retrying cannot help
                raise RuntimeError("GET %s → HTTP %d" % (url, exc.code)) from exc
            last = exc
        except Exception as exc:  # URLError, timeout, socket…
            last = exc
        if attempt < retries - 1:
            time.sleep(delay * (attempt + 1))
    raise RuntimeError("GET %s failed after %d attempts: %s" % (url, retries, last))


# --------------------------------------------------------------------------
# parsing (pure — take the page HTML, touch no network)
# --------------------------------------------------------------------------
def discover_hero_links(home_html):
    """首頁 SSR → Hero 頁 id 清單（出現順序、去重）。/c/Hero_* 是官網活動頁
    的輪播單位；非 Hero 連結（/content/ MVM、/p/ 產品）不收。"""
    out, seen = [], set()
    for hid in _HERO_LINK_RE.findall(home_html or ""):
        if hid in seen:
            continue
        seen.add(hid)
        out.append(hid)
    return out


def hero_slug(hero_id):
    """Hero_Christmas → hero-christmas（ASCII slug，與 MVM tab_id 同風格；
    bake 的 tab_id 須 ASCII＋穩定，前端 chip key／selection 用）。先剝 Hero_
    前綴再 slug 化，避免 hero-hero-christmas 雙重前綴。"""
    name = re.sub(r"^hero[_\-]", "", hero_id, flags=re.I)
    return "hero-" + re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def _unescape(text):
    # &gt; &amp; … → 字面（Travel 頁標題實測含 「2026 &gt; 2027」）。
    return unescape(text)


def extract_title(page_html):
    """<title> → 活動標題（去「| Costco 好市多」後綴＋HTML entity 還原＋
    壓縮空白）。無 title → ''（label 回落 hero_id，call端處理）。"""
    m = _TITLE_RE.search(page_html or "")
    if not m:
        return ""
    title = re.sub(r"\s+", " ", _unescape(m.group(1))).strip()
    return _TITLE_SUFFIX_RE.sub("", title).strip()


def extract_skus(page_html):
    """Hero 頁 SSR → SKU 清單（頁面順序、去重）。任務指定 regex
    `href="[^"]*/p/(\\d+)"`；是否為真實優惠候選由 search API 逐筆驗證決定。"""
    out, seen = [], set()
    for sku in _SKU_HREF_RE.findall(page_html or ""):
        if sku in seen:
            continue
        seen.add(sku)
        out.append(sku)
    return out


def strip_chrome(page_html):
    """去掉 <script>/<style> 內容（非可見文字）——期間抽取只在可見文字上做。"""
    return _CHROME_RE.sub(" ", page_html or "")


def extract_period(page_html):
    """頁面可解析期間字串，或 None（資格規則的證據）。文件順序第一個匹配＝
    最靠近頁首＝「優先在標題/banner 附近找」（站-wide announcement banner 在
    <body> 開頭，產品區在其後）。script/style 已 strip（keyword-map 的期間
    字串不算證據）。"""
    m = _PERIOD_RE.search(strip_chrome(page_html))
    return m.group(0) if m else None


# --------------------------------------------------------------------------
# period resolution (pure)
# --------------------------------------------------------------------------
def _safe_date(year, month, day):
    try:
        return date(year, month, day)
    except ValueError:
        return None  # 13/45、2/30… → 不可解析（資格規則：無期間→不烘）


def resolve_period(period_text, today):
    """期間字串 → (start: date, end: date) 或 None。

    * explicit 年（banner 實測「2026-12-14~12/27」）→ 直接用，不推斷。
    * 無年份 → 候選 {Y-1, Y, Y+1} 取「離今天最近」：距離＝今天對 [start, end]
      區間的天數（區間內＝0；否則到較近端）。同分取較早年（最近一次發生——
      過期頁自然以 end<today 出局，不會冒充未來場；保守：寧可判過期不烘）。
    * 跨年（end 月日 < start 月日）→ end 年＝start 年+1（任務規則）。
    * 月日非法（13/45）→ None（＝無可解析期間，不烘＋記 log）。
    * end 年 explicit 且早於 start 年（反向區間，官網資料矛盾）→ None
      （同上；無此守衛會烘出 end<start 的幽靈期間，前端擋不住 end≥today 者）。
    """
    m = _PERIOD_RE.search(period_text or "")
    if not m:
        return None
    y1, sm, sd, y2, em, ed = m.groups()
    if sm is None or sd is None or em is None or ed is None:
        return None  # regex 結構上保證月/日群非Optional——防禦性守衛給型別 Checker
    sm, sd, em, ed = int(sm), int(sd), int(em), int(ed)
    if y1 is not None:
        y1 = int(y1)
        start = _safe_date(y1, sm, sd)
        if start is None:
            return None
        if y2 is not None:
            end = _safe_date(int(y2), em, ed)
            if end is None or end < start:
                return None  # 反向區間＝矛盾資料 → 不烘（幽靈期間防線）
            return (start, end)
        end_year = y1 + 1 if (em, ed) < (sm, sd) else y1
        end = _safe_date(end_year, em, ed)
        return (start, end) if end is not None else None
    best = None  # (distance, start, end)
    for y in (today.year - 1, today.year, today.year + 1):
        start = _safe_date(y, sm, sd)
        if start is None:
            continue
        end_year = y + 1 if (em, ed) < (sm, sd) else y
        end = _safe_date(end_year, em, ed)
        if end is None:
            continue
        if start <= today <= end:
            dist = 0
        elif today < start:
            dist = (start - today).days
        else:
            dist = (today - end).days
        if best is None or dist < best[0]:  # strict < → 同分取較早年
            best = (dist, start, end)
    return (best[1], best[2]) if best else None


def format_period(start, end):
    """(date, date) → 前端可解析的 bake 字串（與 MVM menu 同格式「YYYY-MM-DD ~
    M/D」）。跨年時 end 必須帶年（「YYYY/M/D」）——前端 parsePeriodEnd 對裸
    M/D 錨定 start 年，跨年不帶年會錨回去年＝幽靈（#131 教訓）。"""
    end_str = (
        "%d/%d" % (end.month, end.day)
        if end.year == start.year
        else "%d/%d/%d" % (end.year, end.month, end.day)
    )
    return "%s ~ %s" % (start.isoformat(), end_str)


# --------------------------------------------------------------------------
# orchestrator (the only place that wires network + parsing together)
# --------------------------------------------------------------------------
def _as_date(today):
    return date.fromisoformat(today) if isinstance(today, str) else today


def refresh(prev_bake, fetch_json, fetch_text, today, delay=0.15):
    """Full daily pipeline. `fetch_json`＝search API（與 mvm_daily 共用），
    `fetch_text`＝頁面 HTML（hero_campaigns.http_get_text）。`today` 為 date 或
    "YYYY-MM-DD"（tests pin it）。Returns (result, report); result is None when
    we must ABORT and keep the existing artifacts（首頁失敗／無 Hero 連結／
    無任何可烘活動）。

    result = {"bake": new mvm.json dict} — 只動 `campaigns` 區塊，tabs 等其餘
    keys 原樣保留（向後相容：現有 MVM 消費者零差異）。source_date 由 MVM
    pipeline（refresh_mvm）持有，本模組不改寫。
    """
    today = _as_date(today)
    report = {
        "discovered": [], "baked": [], "kept_unresolved": [], "removed_gone": [],
        "no_period": [], "expired": [], "no_skus": [], "no_deals": [],
        "kept_undiscovered": [], "gaps": [],
    }
    try:
        home = fetch_text(HOME_URL)
    except Exception as exc:
        report["abort"] = "首頁抓取失敗（%s）— 保留舊 campaigns" % exc
        return None, report
    hero_ids = discover_hero_links(home)
    if not hero_ids:
        report["abort"] = "首頁無 Hero_* 連結（官網輪播結構改了？）— 保留舊 campaigns"
        return None, report
    report["discovered"] = hero_ids

    prev_by_id = {}
    for c in (prev_bake or {}).get("campaigns") or []:
        if isinstance(c, dict) and c.get("tab_id"):
            prev_by_id.setdefault(c["tab_id"], c)

    discovered, campaigns = set(), []
    for hid in hero_ids:
        slug = hero_slug(hid)
        discovered.add(slug)
        try:
            page = fetch_text(HERO_URL.format(hero_id=hid))
        except PageGoneError:
            # #131 契約：確定性 404＝官方撤頁 → 移除舊 entry（唯一主動刪除的證據）
            if slug in prev_by_id:
                report["removed_gone"].append(slug)
            continue
        except Exception:
            # 瞬時失敗 → 保留該頁舊 entry（不因網路抖動縮水，明日重試）
            if slug in prev_by_id:
                campaigns.append(dict(prev_by_id[slug]))
                report["kept_unresolved"].append(slug)
            continue
        if delay:
            time.sleep(delay)

        period_text = extract_period(page)
        resolved = resolve_period(period_text, today) if period_text else None
        if not resolved:
            # 資格規則：無可解析期間（或月日非法）→ 不烘＋記 log；舊 entry 移除
            # （頁還在但不再主張活動期間＝今天不是活動頁）
            report["no_period"].append({"hero_id": hid, "tab_id": slug})
            continue
        start, end = resolved
        if end < today:
            # 期間已結束（官網自己的 banner 說的）→ 不烘＋移除舊 entry；
            # 前端 isPeriodExpired 本來也會排除，這裡移除讓檔案保持乾淨。
            report["expired"].append({"hero_id": hid, "tab_id": slug,
                                      "end": end.isoformat()})
            continue
        skus = extract_skus(page)
        if not skus:
            report["no_skus"].append({"hero_id": hid, "tab_id": slug})
            continue

        # 價格驗證（誠實契約，與 mvm_daily 同一 decide_product）：只有
        # price<basePrice 才烘入；無優惠/缺貨/下架/查詢失敗 → 不烘＋記 gap。
        products, gaps = [], []
        for sku in skus:
            try:
                resp = fetch_json(SEARCH_URL.format(sku=sku))
                prod = _find_product(resp, sku)
                item = {"sku": sku,
                        "name": (prod.get("name") or "") if isinstance(prod, dict) else ""}
                action, detail = decide_product(item, prod)
            except Exception as exc:
                action, detail = "skip", "search API 抓取異常：%s" % exc
            if delay:
                time.sleep(delay)
            if action == "bake":
                products.append({  # key order matches the MVM baked products
                    "name": detail["name"], "sku": detail["sku"],
                    "orig": detail["orig"], "promo": detail["promo"],
                    "discount": detail["discount"],
                })
            else:
                gaps.append({"tab_id": slug, "sku": sku, "reason": detail})
        report["gaps"].extend(gaps)
        if not products:
            # 0 筆驗證優惠 → 不烘（不造 empty hero chip；例如傢俱量販折
            # 「買多省多」在 search API 只回 price==basePrice）＋誠實記 gap
            report["no_deals"].append({"hero_id": hid, "tab_id": slug,
                                       "n_skus": len(skus)})
            continue
        campaigns.append({
            "tab_id": slug,
            "label": extract_title(page) or hid,
            "period": format_period(start, end),
            "url": HERO_URL.format(hero_id=hid),
            "source": "hero",
            "n_products": len(products),
            "products": products,
        })
        report["baked"].append({"tab_id": slug, "n": len(products),
                                "n_skipped": len(gaps)})

    # 不在今日首頁輪播的舊 entry → 保留（首頁是發現來源，但單次輪播變動不
    # 主動刪除；前端依期間排除過期者，#131 保守原則）。
    for tid, c in prev_by_id.items():
        if tid not in discovered:
            campaigns.append(dict(c))
            report["kept_undiscovered"].append(tid)

    if not campaigns and not (prev_bake or {}).get("campaigns"):
        report["abort"] = "無可烘的 Hero 活動（全部不合格/無驗證優惠）— 保留舊 artifacts"
        return None, report
    new_bake = dict(prev_bake or {})  # preserves the existing key order
    new_bake["campaigns"] = campaigns
    return {"bake": new_bake}, report