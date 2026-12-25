"""mvm_daily — #96 daily MVM bake: parse/merge/decide over a mocked fetch.

HTTP is injected (fetch_json callable) — no socket is ever opened here.
Fixtures are trimmed copies of the real shapes captured 2026-12-19 (see #96).
"""
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from mvm_daily import (  # noqa: E402
    CMS_PAGE_URL,
    PageGoneError,
    apply_removed_marks,
    decide_product,
    merge_bake,
    parse_body,
    parse_menu,
    refresh,
    update_manifest,
)

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "scripts"))

import refresh_mvm  # noqa: E402  (#96 MF-3: main() 的 corrupt-manifest fail-safe)


# ---------------------------------------------------------------- fixtures --
MENU_HTML = (
    '<a href="/content/fy27p4-mvm2-weekday">平日限定2026-11-30 ~ 12/18</a>'
    '<a href="/">回首頁</a>'
    '<a href="https://www.costco.com.tw/content/fy27p4-mvm2-w2">優惠期間2026-11-30 ~ 12/20</a>'
    '<a href="/content/fy27p4-mvm2-weekday">平日限定2026-11-30 ~ 12/18</a>'
)
BODY_HTML = (
    '<a href="https://www.costco.com.tw/p/151524"><img alt="KOHLER 電解水生成器" src="a"/></a>'
    '<a href="https://www.costco.com.tw/p/87901"><img alt="五月花 抽取式衛生紙" src="b"/></a>'
    '<a href="https://www.costco.com.tw/p/151524"><img alt="重複錨點" src="c"/></a>'
)
WEEKDAY_BODY = '<a href="https://www.costco.com.tw/p/489"><img alt="福壽 健康調和油" src="d"/></a>'


def _page(menu_html="", body_html=""):
    def composer(name, html):
        return {"row": {"placement_name": name, "row_composer": [
            {"html_render_component_block": {
                "html_render_component_ref": [{"html": html}]}}]}}
    rows = []
    if menu_html:
        rows.append(composer("mvm-Menu", menu_html))
    if body_html:
        rows.append(composer("mvm-Body", body_html))
    return {"page_composer": rows}


W2_PAGE = _page(MENU_HTML, BODY_HTML)
WEEKDAY_PAGE = _page(MENU_HTML, WEEKDAY_BODY)


def _search(price, base, code):
    return {"products": [{"code": code, "price": {"value": price},
                          "basePrice": {"value": base}}]}


class FakeCostco:
    """fetch_json stand-in: CMS pages keyed by tab_id, search keyed by sku.

    `fail_pages` / `fail_skus` raise a generic RuntimeError (simulating
    transient network / 5xx noise — must NEVER mark a tab removed).
    `gone_pages` raises PageGoneError (simulating a deterministic HTTP 404 =
    官方撤頁 — the only thing that may mark a tab removed, #131)."""

    def __init__(self, pages, search, fail_pages=frozenset(), fail_skus=frozenset(),
                 gone_pages=frozenset()):
        self.pages = pages
        self.search = search
        self.fail_pages = fail_pages
        self.fail_skus = fail_skus
        self.gone_pages = gone_pages
        self.urls = []

    def __call__(self, url):
        self.urls.append(url)
        if "cms/pages" in url:
            tid = url.split("pageLabelOrId=")[1].split("&")[0]
            if tid in self.gone_pages:
                raise PageGoneError("GET ... HTTP 404")
            if tid in self.fail_pages:
                raise RuntimeError("GET ... HTTP 404")
            return self.pages[tid]
        sku = url.split("query=")[1].split("&")[0]
        if sku in self.fail_skus:
            raise RuntimeError("timeout")
        return self.search[sku]


MANIFEST = {
    "url": "https://www.costco.com.tw/content/fy27p4-mvm2-weekday",
    "scraped_at": "2026-11-16",
    "method": "API JSON (SKU+品名) + 圖片(價格未 vision，需手動)",
    "tabs": [
        {"tab_id": "fy27p4-mvm2-weekday", "label": "平日限定 2026-11-30 ~ 12/18", "count": 9},
        {"tab_id": "fy27p4-mvm2-w2", "label": "優惠期間 2026-11-30 ~ 12/20", "count": 39},
    ],
}
MENU = [
    {"tab_id": "fy27p4-mvm2-weekday", "label": "平日限定", "period": "2026-11-30 ~ 12/18"},
    {"tab_id": "fy27p4-mvm2-w2", "label": "優惠期間", "period": "2026-11-30 ~ 12/20"},
]


def _tab(tid, products, label="舊標籤", period="舊期間"):
    return {"tab_id": tid, "label": label, "period": period,
            "n_products": len(products), "products": products,
            "url": "https://www.costco.com.tw/content/%s" % tid}


OLD_WD = [_tab("fy27p4-mvm2-weekday", [
    {"name": "福壽 健康調和油", "sku": 489, "orig": 449, "promo": 359,
     "discount": 90, "cat": "食品"}], label="平日限定", period="2026-11-30 ~ 12/18")]
OLD_W2 = [_tab("fy27p4-mvm2-w2", [
    {"name": "KOHLER 電解水生成器", "sku": 151524, "orig": 1289, "promo": 969,
     "discount": 320, "cat": "家電"}], label="優惠期間", period="2026-11-30 ~ 12/20")]
OLD_TABS = OLD_WD + OLD_W2

# #131 fixtures（2026-12-25 實際 bake 的幽靈 tab）：blackfriday 從未出現在
# manifest 2026-11-16 偵測基準（untracked，要靠 probe 探測）；cyberland 有被
# 追蹤（manifest 遍歷即知 404）。兩者的「敬請期待」佔位頁都已被官網撤掉。
GHOST_BF = _tab("fy27p4-mvm2-blackfriday", [], label="黑色購物週", period="敬請期待")
GHOST_CL = _tab("fy27p4-mvm2-cyberland", [], label="網購星期一", period="敬請期待")
MANIFEST_GHOSTS = {
    "url": MANIFEST["url"],
    "scraped_at": "2026-11-16",
    "method": MANIFEST["method"],
    "tabs": [
        {"tab_id": "fy27p4-mvm2-weekday", "label": "平日限定 2026-11-30 ~ 12/18", "count": 9},
        {"tab_id": "fy27p4-mvm2-w2", "label": "優惠期間 2026-11-30 ~ 12/20", "count": 39},
        {"tab_id": "fy27p4-mvm2-cyberland", "label": "網購星期一", "count": 0},
    ],
}
GHOST_SEARCH = {
    "151524": _search(969.0, 1289.0, "151524"),
    "87901": {"products": [{"code": "87901", "price": None, "basePrice": None}]},
    "489": _search(489.0, 489.0, "489"),
}
GHOST_PAGES = {"fy27p4-mvm2-weekday": WEEKDAY_PAGE, "fy27p4-mvm2-w2": W2_PAGE}


# ---------------------------------------------------------------- parsing --
def test_parse_menu_dedupes_and_splits_label_period():
    # 真實 menu 每項出現兩次（相對＋絕對 href）→ 依 tab_id 去重；非 content href 忽略
    assert parse_menu(W2_PAGE) == [
        {"tab_id": "fy27p4-mvm2-weekday", "label": "平日限定", "period": "2026-11-30 ~ 12/18"},
        {"tab_id": "fy27p4-mvm2-w2", "label": "優惠期間", "period": "2026-11-30 ~ 12/20"},
    ]


def test_parse_menu_keeps_a_periodless_label_whole():
    page = _page('<a href="/content/fy27p4-mvm2-cyberland">網購星期一 (敬請期待)</a>')
    assert parse_menu(page) == [
        {"tab_id": "fy27p4-mvm2-cyberland", "label": "網購星期一 (敬請期待)", "period": ""},
    ]


def test_parse_menu_empty_or_missing_page():
    assert parse_menu({"page_composer": []}) == []
    assert parse_menu({}) == []


def test_parse_body_extracts_and_dedupes_sku_name():
    assert parse_body(W2_PAGE) == [
        {"sku": "151524", "name": "KOHLER 電解水生成器"},
        {"sku": "87901", "name": "五月花 抽取式衛生紙"},
    ]


def test_parse_body_empty_page():
    assert parse_body(_page()) == []


# -------------------------------------------------------------- decisions --
def test_decide_product_bakes_a_verified_online_discount():
    item = {"sku": "151524", "name": "KOHLER 電解水生成器"}
    product = _search(969.0, 1289.0, "151524")["products"][0]
    action, detail = decide_product(item, product)
    assert action == "bake"
    assert detail == {"sku": 151524, "name": "KOHLER 電解水生成器",
                      "orig": 1289, "promo": 969, "discount": 320}


def test_decide_product_skips_a_missing_price():
    item = {"sku": "87901", "name": "五月花"}
    product = {"code": "87901", "price": None, "basePrice": None}
    action, detail = decide_product(item, product)
    assert action == "skip"
    assert "無價格" in detail


def test_decide_product_skips_a_store_only_item_with_no_online_discount():
    item = {"sku": "489", "name": "福壽"}
    product = _search(489.0, 489.0, "489")["products"][0]
    action, detail = decide_product(item, product)
    assert action == "skip"
    assert "無線上優惠" in detail


def test_decide_product_skips_a_sku_the_search_api_cannot_find():
    action, detail = decide_product({"sku": "99894", "name": ""}, None)
    assert action == "skip"
    assert "查無" in detail


def test_decide_product_skips_an_invalid_base_price():
    # #96 MF-2: basePrice 0／負數 → skip「basePrice 無效」（不烘、不崩潰）。
    item = {"sku": "151524", "name": "KOHLER 電解水生成器"}
    for bad in (0, -5):
        product = {"code": "151524", "price": {"value": 969.0},
                   "basePrice": {"value": bad}}
        action, detail = decide_product(item, product)
        assert action == "skip"
        assert "basePrice 無效" in detail


# ------------------------------------------------------------------ merge --
def test_merge_replaces_a_tab_with_verified_products():
    decisions = [
        ({"sku": "151524", "name": "KOHLER 電解水生成器"}, "bake",
         {"sku": 151524, "name": "KOHLER 電解水生成器", "orig": 1289,
          "promo": 969, "discount": 320}),
        ({"sku": "87901", "name": "五月花"}, "skip", "無價格（缺貨？）"),
    ]
    results = {
        "fy27p4-mvm2-w2": {"decisions": decisions, "failed": False},
        "fy27p4-mvm2-weekday": {"decisions": [], "failed": False},
    }
    tabs, report = merge_bake(OLD_TABS, MENU, results)
    w2 = [t for t in tabs if t["tab_id"] == "fy27p4-mvm2-w2"][0]
    assert w2["n_products"] == 1
    assert w2["products"] == [{"name": "KOHLER 電解水生成器", "sku": 151524,
                               "orig": 1289, "promo": 969, "discount": 320, "cat": "家電"}]
    assert w2["label"] == "優惠期間"
    assert w2["period"] == "2026-11-30 ~ 12/20"
    assert report["replaced"] == [{"tab_id": "fy27p4-mvm2-w2", "n": 1, "n_skipped": 1}]
    assert report["skipped"][0]["sku"] == "87901"


def test_merge_keeps_an_old_tab_when_nothing_verifies():
    # 賣場限定檔期：search API 只回 price==basePrice → 0 筆驗證 → 保留舊 bake
    decisions = [({"sku": "489", "name": "福壽"}, "skip", "無線上優惠")]
    results = {
        "fy27p4-mvm2-weekday": {"decisions": decisions, "failed": False},
        "fy27p4-mvm2-w2": {"decisions": [], "failed": False},
    }
    tabs, report = merge_bake(OLD_TABS, MENU, results)
    wd = [t for t in tabs if t["tab_id"] == "fy27p4-mvm2-weekday"][0]
    assert wd["products"][0]["promo"] == 359  # 舊 vision 價格原封不動
    assert wd["label"] == "平日限定"  # kept：label/period 不被 menu 覆蓋
    # menu 順序：weekday（有 skip）與 w2（無決定）皆 kept
    assert report["kept"] == [
        {"tab_id": "fy27p4-mvm2-weekday", "n_skipped": 1},
        {"tab_id": "fy27p4-mvm2-w2", "n_skipped": 0},
    ]


def test_merge_keeps_the_old_tab_on_fetch_failure():
    results = {
        "fy27p4-mvm2-w2": {"decisions": [], "failed": True},
        "fy27p4-mvm2-weekday": {"decisions": [], "failed": False},
    }
    tabs, report = merge_bake(OLD_TABS, MENU, results)
    w2 = [t for t in tabs if t["tab_id"] == "fy27p4-mvm2-w2"][0]
    assert w2["products"][0]["promo"] == 969  # 舊 bake 完整保留（不因抖動縮水）
    assert report["unresolved"] == [{"tab_id": "fy27p4-mvm2-w2", "n": 0}]


def test_merge_adds_a_new_live_tab_with_products():
    menu = MENU + [{"tab_id": "fy27p5-mvm2-w3", "label": "優惠期間",
                    "period": "2027-01-01 ~ 01/31"}]
    results = {
        "fy27p5-mvm2-w3": {"decisions": [
            ({"sku": "1", "name": "N"}, "bake",
             {"sku": 1, "name": "N", "orig": 100, "promo": 90, "discount": 10})],
            "failed": False},
        "fy27p4-mvm2-weekday": {"decisions": [], "failed": False},
        "fy27p4-mvm2-w2": {"decisions": [], "failed": False},
    }
    tabs, report = merge_bake(OLD_TABS, menu, results)
    new = [t for t in tabs if t["tab_id"] == "fy27p5-mvm2-w3"][0]
    assert new["n_products"] == 1
    assert new["products"][0]["sku"] == 1
    assert report["added"] == [{"tab_id": "fy27p5-mvm2-w3", "n": 1}]


def test_merge_adds_an_empty_new_tab_instead_of_fabricating():
    menu = MENU + [{"tab_id": "fy27p5-mvm2-w3", "label": "新檔期", "period": ""}]
    results = {
        "fy27p5-mvm2-w3": {"decisions": [
            ({"sku": "1", "name": "N"}, "skip", "無價格")], "failed": False},
        "fy27p4-mvm2-weekday": {"decisions": [], "failed": False},
        "fy27p4-mvm2-w2": {"decisions": [], "failed": False},
    }
    tabs, report = merge_bake([], menu, results)
    new = [t for t in tabs if t["tab_id"] == "fy27p5-mvm2-w3"][0]
    assert new["products"] == []
    assert new["n_products"] == 0
    assert "note" in new  # 明示缺口，不是無言的 empty 陣列
    # 空 prev bake ＋ 3 個 menu 檔期皆無驗證價 → 全數 added_empty（menu 順序）
    assert report["added_empty"] == [
        "fy27p4-mvm2-weekday", "fy27p4-mvm2-w2", "fy27p5-mvm2-w3"]


def test_merge_carries_name_and_cat_and_flags_new_skus_without_cat():
    decisions = [
        ({"sku": "151524", "name": ""}, "bake",  # body alt 空 → 沿用舊名
         {"sku": 151524, "name": "", "orig": 1289, "promo": 969, "discount": 320}),
        ({"sku": "926599", "name": "鍾根堂 紅人參"}, "bake",  # 新 sku：無舊 cat
         {"sku": 926599, "name": "鍾根堂 紅人參", "orig": 1000, "promo": 800,
          "discount": 200}),
    ]
    results = {
        "fy27p4-mvm2-w2": {"decisions": decisions, "failed": False},
        "fy27p4-mvm2-weekday": {"decisions": [], "failed": False},
    }
    tabs, report = merge_bake(OLD_TABS, MENU, results)
    w2 = [t for t in tabs if t["tab_id"] == "fy27p4-mvm2-w2"][0]
    by_sku = {p["sku"]: p for p in w2["products"]}
    assert by_sku[151524]["name"] == "KOHLER 電解水生成器"  # 舊名帶入
    assert by_sku[151524]["cat"] == "家電"
    assert "cat" not in by_sku[926599]  # 新 sku 無 cat＝誠實缺
    assert report["no_cat"] == [926599]


# --------------------------------------------------------------- manifest --
def test_update_manifest_advances_date_and_records_gaps_without_touching_tabs():
    report = {
        "replaced": [{"tab_id": "fy27p4-mvm2-w2", "n": 33, "n_skipped": 7}],
        "kept": [{"tab_id": "fy27p4-mvm2-weekday", "n_skipped": 10}],
        "unresolved": [], "added": [], "added_empty": [],
        "skipped": [{"tab_id": "fy27p4-mvm2-w2", "sku": "87901", "reason": "無價格"}],
        "no_cat": [], "menu": ["fy27p4-mvm2-weekday", "fy27p4-mvm2-w2"],
    }
    out = update_manifest(MANIFEST, "2026-12-19", report, MENU)
    assert out["scraped_at"] == "2026-12-19"
    assert out["tabs"] == MANIFEST["tabs"]  # 偵測基準原封不動
    assert out["daily"]["last_refresh"] == "2026-12-19"
    statuses = {lt["tab_id"]: lt["status"] for lt in out["daily"]["live_tabs"]}
    assert statuses == {"fy27p4-mvm2-weekday": "kept", "fy27p4-mvm2-w2": "baked"}
    assert any("87901" in g for g in out["daily"]["gaps"])
    assert "vision" in out["method"]


def test_update_manifest_does_not_mutate_the_input():
    report = {"replaced": [], "kept": [], "unresolved": [], "added": [],
              "added_empty": [], "skipped": [], "no_cat": [], "menu": []}
    update_manifest(MANIFEST, "2026-12-19", report, [])
    assert MANIFEST["scraped_at"] == "2026-11-16"
    assert "daily" not in MANIFEST


# ------------------------------------------------------- end-to-end (fake) --
def test_refresh_end_to_end_with_a_fake_fetch():
    pages = {"fy27p4-mvm2-weekday": WEEKDAY_PAGE, "fy27p4-mvm2-w2": W2_PAGE}
    search = {
        "151524": _search(969.0, 1289.0, "151524"),
        "87901": {"products": [{"code": "87901", "price": None, "basePrice": None}]},
        "489": _search(489.0, 489.0, "489"),
    }
    fake = FakeCostco(pages, search)
    prev_bake = {"source": "Costco", "source_date": "2026-11-16",
                 "price_types": {}, "tabs": OLD_TABS}
    result, report = refresh(MANIFEST, prev_bake, fake, "2026-12-19", delay=0)
    assert result is not None
    bake = result["bake"]
    assert bake["source_date"] == "2026-12-19"
    w2 = [t for t in bake["tabs"] if t["tab_id"] == "fy27p4-mvm2-w2"][0]
    assert w2["n_products"] == 1  # 151524 烘入；87901 無價格不烘
    wd = [t for t in bake["tabs"] if t["tab_id"] == "fy27p4-mvm2-weekday"][0]
    assert wd["products"][0]["promo"] == 359  # 賣場限定：舊 bake 保留
    assert result["manifest"]["scraped_at"] == "2026-12-19"
    # URL 組態：CMS 每 tab 一次 + search 每 sku 一次（無多餘請求）
    assert fake.urls.count(CMS_PAGE_URL.format(tab_id="fy27p4-mvm2-w2")) == 1
    assert any("query=151524" in u for u in fake.urls)
    assert any("query=489" in u for u in fake.urls)


def test_refresh_fetches_a_menu_tab_the_manifest_does_not_track():
    # 新檔期上線（menu 有、manifest 無）→ 自動抓其 CMS 頁並烘入
    pages = {
        "fy27p4-mvm2-w2": _page(
            '<a href="/content/fy27p5-mvm2-w3">優惠期間2027-01-01 ~ 01/31</a>', BODY_HTML),
        "fy27p5-mvm2-w3": _page(
            '<a href="/content/fy27p5-mvm2-w3">優惠期間2027-01-01 ~ 01/31</a>', BODY_HTML),
    }
    search = {
        "151524": _search(969.0, 1289.0, "151524"),
        "87901": {"products": [{"code": "87901", "price": None, "basePrice": None}]},
    }
    manifest = {"tabs": [{"tab_id": "fy27p4-mvm2-w2", "count": 39}]}
    fake = FakeCostco(pages, search)
    result, report = refresh(manifest, {"tabs": OLD_TABS}, fake, "2026-12-19", delay=0)
    assert result is not None
    assert any("pageLabelOrId=fy27p5-mvm2-w3" in u for u in fake.urls)
    assert report["added"] == [{"tab_id": "fy27p5-mvm2-w3", "n": 1}]


def test_refresh_aborts_when_every_cms_page_fails():
    fake = FakeCostco({}, {},
                      fail_pages={"fy27p4-mvm2-weekday", "fy27p4-mvm2-w2"})
    result, report = refresh(MANIFEST, {"tabs": OLD_TABS}, fake, "2026-12-19", delay=0)
    assert result is None
    assert "保留舊 artifacts" in report["abort"]
    assert fake.urls  # 它真的試過


def test_refresh_aborts_when_the_menu_is_empty():
    pages = {"fy27p4-mvm2-weekday": _page("", BODY_HTML),
             "fy27p4-mvm2-w2": _page("", BODY_HTML)}
    fake = FakeCostco(pages, {})
    result, report = refresh(MANIFEST, {"tabs": OLD_TABS}, fake, "2026-12-19", delay=0)
    assert result is None
    assert "menu" in report["abort"]


def test_refresh_keeps_the_old_bake_and_records_gaps_when_a_sku_fails():
    # #96 MF-2: search API 429/5xx（fail_skus）→ 該 sku 記「抓取異常」，舊 bake
    # 完整保留，manifest daily.gaps 記一筆（不縮水、不崩潰）。
    pages = {"fy27p4-mvm2-weekday": WEEKDAY_PAGE, "fy27p4-mvm2-w2": W2_PAGE}
    search = {
        "151524": _search(969.0, 1289.0, "151524"),
        "87901": {"products": [{"code": "87901", "price": None, "basePrice": None}]},
        "489": _search(489.0, 489.0, "489"),
    }
    fake = FakeCostco(pages, search, fail_skus={"151524"})
    result, report = refresh(MANIFEST, {"tabs": OLD_TABS}, fake, "2026-12-19", delay=0)
    assert result is not None
    w2 = [t for t in result["bake"]["tabs"] if t["tab_id"] == "fy27p4-mvm2-w2"][0]
    assert w2["products"][0]["promo"] == 969  # 舊 bake 原封不動（不因抖動縮水）
    assert any(s["sku"] == "151524" and "抓取異常" in s["reason"]
               for s in report["skipped"])
    assert any("151524" in g and "抓取異常" in g
               for g in result["manifest"]["daily"]["gaps"])
    assert any(k["tab_id"] == "fy27p4-mvm2-w2" for k in report["kept"])


def test_refresh_marks_an_anchorless_body_unresolved_and_bakes_no_empty_tab():
    # #96 MF-2: 檔期頁無產品錨點 → failed=True → unresolved，保留舊 bake，
    # 絕不烘一個 empty tab（與「查無驗證價」的 added_empty 區隔）。
    pages = {"fy27p4-mvm2-weekday": _page(MENU_HTML, ""),
             "fy27p4-mvm2-w2": _page(MENU_HTML, "")}
    fake = FakeCostco(pages, {})
    result, report = refresh(MANIFEST, {"tabs": OLD_TABS}, fake, "2026-12-19", delay=0)
    assert result is not None
    assert {u["tab_id"] for u in report["unresolved"]} == {
        "fy27p4-mvm2-weekday", "fy27p4-mvm2-w2"}
    wd = [t for t in result["bake"]["tabs"]
          if t["tab_id"] == "fy27p4-mvm2-weekday"][0]
    assert wd["products"][0]["promo"] == 359  # 舊 bake 保留
    assert not report["added_empty"]  # 失敗 ≠ 無驗證價：不烘 empty tab


# --------------------------------------------------------------------- #131 --
def test_apply_removed_marks_pure_rules():
    # 純函數規則：確定性 404 標記、200/menu 解除、無證據保留 prev 狀態。
    # menu 優先——官網 menu 仍列的檔期就算單頁 404 也不標（避免 CDN 誤殺）。
    tabs = [
        {"tab_id": "gone", "label": "A"},                       # 404 → 標記
        {"tab_id": "up", "label": "B", "removed": True},        # 舊標記 + 200 → 解除
        {"tab_id": "menu-tab", "label": "C", "removed": True},  # 舊標記 + 在 menu → 解除
        {"tab_id": "stale", "label": "D", "removed": True},     # 無證據 → 保留舊標記
        {"tab_id": "clean", "label": "E"},                      # 無證據 → 保持乾淨
    ]
    removed = apply_removed_marks(
        tabs,
        page_gone={"gone", "menu-tab"},
        page_up={"up"},
        menu_ids={"menu-tab"},
    )
    by_id = {t["tab_id"]: t for t in tabs}
    assert by_id["gone"].get("removed") is True
    assert "removed" not in by_id["up"]
    assert "removed" not in by_id["menu-tab"]  # menu 優先，404 不標記
    assert by_id["stale"].get("removed") is True  # 抖動不改寫事實
    assert "removed" not in by_id["clean"]
    assert removed == ["gone", "stale"]


def test_refresh_marks_removed_on_deterministic_404():
    # #131 核心場景（2026-12-25 實測重現）：tracked 的 cyberland 在 manifest
    # 遍歷階段吃到 PageGoneError；untracked 的 blackfriday 由 probe 探測到 404。
    # 兩者標 removed:true 並記進 manifest daily.removed；menu 上的活檔期不受影響。
    fake = FakeCostco(GHOST_PAGES, GHOST_SEARCH,
                      gone_pages={"fy27p4-mvm2-cyberland", "fy27p4-mvm2-blackfriday"})
    prev_bake = {"tabs": OLD_TABS + [GHOST_BF, GHOST_CL]}
    result, report = refresh(MANIFEST_GHOSTS, prev_bake, fake, "2026-12-25", delay=0)
    assert result is not None
    by_id = {t["tab_id"]: t for t in result["bake"]["tabs"]}
    assert by_id["fy27p4-mvm2-blackfriday"].get("removed") is True
    assert by_id["fy27p4-mvm2-cyberland"].get("removed") is True
    assert "removed" not in by_id["fy27p4-mvm2-weekday"]  # 活檔期不受影響
    assert "removed" not in by_id["fy27p4-mvm2-w2"]
    # 幽靈 tab 的舊資料原樣保留（只加標記、不刪內容）
    assert by_id["fy27p4-mvm2-blackfriday"]["label"] == "黑色購物週"
    assert report["removed"] == ["fy27p4-mvm2-blackfriday", "fy27p4-mvm2-cyberland"]
    assert result["manifest"]["daily"]["removed"] == report["removed"]
    # untracked tab 真的被 probe 過（blackfriday 不在 manifest tabs[] 裡）
    assert any("pageLabelOrId=fy27p4-mvm2-blackfriday" in u for u in fake.urls)


def test_refresh_clears_removed_when_page_answers_200():
    # removed 後頁面恢復 200 → 解除標記；又見 404 → 維持標記（誠實反映現況）。
    pages = dict(GHOST_PAGES)
    pages["fy27p4-mvm2-blackfriday"] = _page("", "")  # blackfriday 頁回來了
    fake = FakeCostco(pages, GHOST_SEARCH, gone_pages={"fy27p4-mvm2-cyberland"})
    prev_bake = {"tabs": OLD_TABS + [dict(GHOST_BF, removed=True),
                                     dict(GHOST_CL, removed=True)]}
    result, report = refresh(MANIFEST_GHOSTS, prev_bake, fake, "2026-12-26", delay=0)
    assert result is not None
    by_id = {t["tab_id"]: t for t in result["bake"]["tabs"]}
    assert "removed" not in by_id["fy27p4-mvm2-blackfriday"]  # 200 → 解除
    assert by_id["fy27p4-mvm2-cyberland"].get("removed") is True  # 還是 404 → 維持
    assert report["removed"] == ["fy27p4-mvm2-cyberland"]
    assert result["manifest"]["daily"]["removed"] == ["fy27p4-mvm2-cyberland"]


def test_refresh_never_marks_on_transient_failure():
    # 瞬時錯誤（generic RuntimeError＝5xx/網路抖動）絕不標記、也絕不解除舊標記
    # （failed→kept：不因網路問題縮水或改寫事實）。
    fake = FakeCostco(GHOST_PAGES, GHOST_SEARCH,
                      fail_pages={"fy27p4-mvm2-cyberland", "fy27p4-mvm2-blackfriday"})
    prev_bake = {"tabs": OLD_TABS + [GHOST_BF, dict(GHOST_CL, removed=True)]}
    result, report = refresh(MANIFEST_GHOSTS, prev_bake, fake, "2026-12-25", delay=0)
    assert result is not None  # menu 來自 weekday/w2，不因 ghost 失敗而 abort
    by_id = {t["tab_id"]: t for t in result["bake"]["tabs"]}
    assert "removed" not in by_id["fy27p4-mvm2-blackfriday"]  # 抖動不標記
    assert by_id["fy27p4-mvm2-cyberland"].get("removed") is True  # 舊標記保留
    # daily.removed 誠實反映「現行標記狀態」（stale mark 仍算在內）
    assert report["removed"] == ["fy27p4-mvm2-cyberland"]


def test_refresh_records_no_removed_for_clean_bake():
    # 向後相容：無撤頁證據時 daily.removed 為空 list、tabs 不帶 removed 欄位。
    fake = FakeCostco(GHOST_PAGES, GHOST_SEARCH)
    result, report = refresh(MANIFEST, {"tabs": OLD_TABS}, fake, "2026-12-25", delay=0)
    assert result is not None
    assert report["removed"] == []
    assert result["manifest"]["daily"]["removed"] == []
    assert all("removed" not in t for t in result["bake"]["tabs"])


def test_http_get_json_maps_404_to_page_gone(monkeypatch):
    # http_get_json 的 HTTP 縫：確定性 404 → PageGoneError（不重試）；403/429
    # → 一般 RuntimeError（非撤頁證據）。monkeypatch urlopen——仍不開 socket。
    from email.message import Message
    import urllib.error
    import urllib.request

    import mvm_daily

    calls = []

    def fake_urlopen(req, timeout=None):
        calls.append(req.full_url)
        code = 404 if "gone" in req.full_url else 403
        raise urllib.error.HTTPError(req.full_url, code, "x", Message(), None)

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    with pytest.raises(PageGoneError):
        mvm_daily.http_get_json("https://x/gone", retries=3, delay=0)
    assert len(calls) == 1  # 404 是 Deterministic——不重試
    with pytest.raises(RuntimeError) as excinfo:
        mvm_daily.http_get_json("https://x/forbidden", retries=1, delay=0)
    assert not isinstance(excinfo.value, PageGoneError)  # 403 ≠ 撤頁證據


# ------------------------------------------------------ main() fail-safe --
def test_main_fails_safe_on_a_corrupt_manifest(tmp_path, monkeypatch, capsys):
    # #96 MF-3: corrupt manifest.json → main() loudly warn + 回傳 0（不 crash、
    # 不紅排程）；--write-only 下連 artifact 都不寫、不 commit。
    bad = tmp_path / "manifest.json"
    bad.write_text("{ not-json", encoding="utf-8")
    monkeypatch.setattr(refresh_mvm, "MANIFEST", str(bad))
    monkeypatch.setattr(refresh_mvm, "MVM_DIR", str(tmp_path / "mvm"))
    monkeypatch.setattr(refresh_mvm, "FRONTEND_BAKE", str(tmp_path / "nope.json"))
    monkeypatch.setattr(sys, "argv", ["refresh_mvm.py", "--write-only"])
    assert refresh_mvm.main() == 0
    assert "FAIL-SAFE" in capsys.readouterr().err