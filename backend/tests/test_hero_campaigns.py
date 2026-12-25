"""hero_campaigns — #137: Hero 活動頁每日 bake 的發現/資格/期間/驗證/fail-safe。

HTTP is injected (fetch_text/fetch_json callables) — no socket is ever opened here.
Fixtures are trimmed copies of the real shapes captured 2026-12-25 (see #137):
首頁 SSR 的 /c/Hero_* 連結、Hero 頁的 <title>＋/p/{sku} 錘點＋站-wide banner
期間、search API 的 price/basePrice。
"""
import os
import sys
from datetime import date

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from hero_campaigns import (  # noqa: E402
    HOME_URL,
    discover_hero_links,
    extract_period,
    extract_skus,
    extract_title,
    format_period,
    hero_slug,
    refresh,
    resolve_period,
)
from mvm_daily import PageGoneError  # noqa: E402

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "scripts"))

import refresh_hero  # noqa: E402  (#137: main() 的 corrupt-bake fail-safe)

TODAY = date(2026, 12, 25)  # pinned "today" — 耶誕活動有效期間內


# ---------------------------------------------------------------- fixtures --
HOME_HTML = (
    '<html><body>'
    '<a href="/c/Hero_Christmas">妝點聖誕氣息</a>'
    '<a href="https://www.costco.com.tw/c/Hero_Travel">跨年必備</a>'
    '<a href="/c/Hero_Christmas?utm=x">重複連結</a>'
    '<a href="/content/fy27p4-mvm2-w2">MVM 檔期</a>'
    '<a href="/p/111136">產品錨點</a>'
    "</body></html>"
)


def _hero_page(title, skus, period="12/14~12/27", banner=True):
    """Hero 頁 SSR 縮影：站-wide announcement banner（HTML、帶期間）＋產品
    錨點＋script 內的 keyword-map（期間字串不是頁面證據，應被 strip）。"""
    banner_html = (
        '<sip-announcement-banner>2026-%s期間購買傢俱商品</sip-announcement-banner>'
        % period
        if banner and period
        else ""
    )
    sku_html = "".join(
        '<a href="/p/%s" class="product-link"><span>%s</span></a>' % (s, s)
        for s in skus
    )
    return (
        "<html><head><title>%s | Costco 好市多</title></head><body>"
        "%s<script>var kw = {'%s 指定傢俱': '/c/Hero_FurnitureSale'};</script>"
        "%s</body></html>" % (title, banner_html, period or "無", sku_html)
    )


# <title>（probe137d）：妝點章節氣息 / 章節倒數。
CHRISTMAS_TITLE = "\u599d\u9ede\u8056\u8a95\u6c23\u606f / \u8056\u8a95\u5012\u6578"
CHRISTMAS_PAGE = _hero_page(CHRISTMAS_TITLE, ["111136", "222222", "333333"])
TRAVEL_PAGE = _hero_page("2026 &gt; 2027 跨年必備", ["444444", "555555"])


def _search(price, base, code, name="商品"):
    return {"products": [{"code": code, "name": name,
                          "price": {"value": price}, "basePrice": {"value": base}}]}


class FakeHero:
    """fetch_text/fetch_json stand-in: 首頁＋Hero 頁 keyed by hero_id，search
    keyed by sku。`fail_pages`/`gone_pages` 模擬瞬時失敗／確定性 404（#131）。"""

    def __init__(self, home=HOME_HTML, pages=None, search=None,
                 fail_pages=frozenset(), gone_pages=frozenset(), fail_home=False):
        self.home = home
        self.pages = pages or {}
        self.search = search or {}
        self.fail_pages = fail_pages
        self.gone_pages = gone_pages
        self.fail_home = fail_home

    def fetch_text(self, url):
        if url == HOME_URL:
            if self.fail_home:
                raise RuntimeError("network down")
            return self.home
        hid = url.rsplit("/c/", 1)[1]
        if hid in self.gone_pages:
            raise PageGoneError("GET %s → HTTP 404" % url)
        if hid in self.fail_pages:
            raise RuntimeError("transient 5xx")
        if hid in self.pages:
            return self.pages[hid]
        raise RuntimeError("unknown page %s" % hid)

    def fetch_json(self, url):
        sku = url.split("query=", 1)[1].split("&", 1)[0]
        if sku in self.search:
            return self.search[sku]
        return {"products": []}  # 查無此 SKU（下架？）


SEARCH_MIX = {
    "111136": _search(1999, 2499, "111136", "3M 涼透被"),      # 優惠 → 烘
    "222222": _search(499, 499, "222222", "無優惠品"),           # price==base → 不烘
    # 333333 查無（下架）→ 不烘
    "444444": _search(899, 1149, "444444", "行李箱"),            # 優惠 → 烘
}


# ---------------------------------------------------------------- discovery --
def test_discover_hero_links_dedupes_and_ignores_non_hero():
    assert discover_hero_links(HOME_HTML) == ["Hero_Christmas", "Hero_Travel"]
    assert discover_hero_links("") == []
    assert discover_hero_links(None) == []


def test_hero_slug_is_ascii_stable():
    assert hero_slug("Hero_Christmas") == "hero-christmas"
    assert hero_slug("Hero_FurnitureSale") == "hero-furnituresale"


# ---------------------------------------------------------------- extraction --
def test_extract_title_strips_site_suffix_and_unescapes():
    assert extract_title(CHRISTMAS_PAGE) == CHRISTMAS_TITLE
    assert extract_title(TRAVEL_PAGE) == "2026 > 2027 跨年必備"
    # dash 變體（實測 Hero_Bedding「…推薦- Costco好市多」）
    assert extract_title("<title>舒適睡眠- Costco好市多</title>") == "舒適睡眠"
    assert extract_title("<html></html>") == ""


def test_extract_skus_page_order_deduped():
    page = ('<a href="/p/111136">a</a><a href="https://www.costco.com.tw/p/222222">b</a>'
            '<a href="/p/111136?x=1">dup</a>')
    assert extract_skus(page) == ["111136", "222222"]


def test_extract_period_ignores_script_chrome():
    # keyword-map script 內的期間字串不算證據；banner（HTML）才算。
    # fixture banner 為「2026-12/14~12/27」（explicit 年＋混合格式，regex 收）。
    assert extract_period(CHRISTMAS_PAGE) == "2026-12/14~12/27"
    script_only = "<html><script>var a='12/14~12/27'</script><body>hi</body></html>"
    assert extract_period(script_only) is None
    assert extract_period("<html><body>沒有期間</body></html>") is None


# ---------------------------------------------------------- period resolve --
def test_resolve_period_current_valid():
    # 任務測試案例：當前有效（12/14~12/27，today=12/25 在區間內）
    assert resolve_period("12/14~12/27", TODAY) == (date(2026, 12, 14), date(2026, 12, 27))


def test_resolve_period_expired():
    # 已過期：10/1~10/7 離今天最近的年份是 2026（已結束）→ end<today 由 caller 排除
    assert resolve_period("10/1~10/7", TODAY) == (date(2026, 10, 1), date(2026, 10, 7))


def test_resolve_period_cross_year():
    # 跨年（12/28~1/3）：start 取最近年 2026-12-28，end 年＝start+1
    assert resolve_period("12/28~1/3", TODAY) == (date(2026, 12, 28), date(2027, 1, 3))


def test_resolve_period_future():
    # 未來場：1/1~1/15 離今天最近的是 2027（7 天後），不是剛結束的 2026
    assert resolve_period("1/1~1/15", TODAY) == (date(2027, 1, 1), date(2027, 1, 15))


def test_resolve_period_explicit_year_wins():
    # banner 實測格式「2026-12-14~12/27」：explicit 年直接用，不推斷
    assert resolve_period("2026-12-14~12/27", TODAY) == (date(2026, 12, 14), date(2026, 12, 27))
    assert resolve_period("2027-01-01~1/15", TODAY) == (date(2027, 1, 1), date(2027, 1, 15))


def test_resolve_period_invalid_dates_are_none():
    assert resolve_period("13/45~12/27", TODAY) is None
    assert resolve_period("abc", TODAY) is None
    assert resolve_period("", TODAY) is None
    assert resolve_period(None, TODAY) is None


def test_resolve_period_tie_prefers_earlier_year():
    # 同分（leap 年構造：2024-01-03～2025-01-01 全 364 天，真正中點 2024-07-03
    # 距 2024 與 2025 檔期各 182 天）→ 取較早年（最近一次發生＝保守：過期頁
    # 不冒充未來場）。錨點必須是真正中點——若用 07-02（距 181/183 不同分），
    # strict-< 的 tie-break 規則失去鑑別力（<= 回歸選 2025 也抓不到）。
    assert resolve_period("1/1~1/3", date(2024, 7, 3)) == (date(2024, 1, 1), date(2024, 1, 3))


def test_resolve_period_reversed_explicit_range_is_none():
    # 幽靈期間防線（#137 審查）：end 年 explicit 且早於 start（官網筆誤／反向
    # 區間）→ 視為不可解析、不烘（與月日非法 13/45 同哲學）。無此守衛時
    # refresh() 會烘出 end<start 的幽靈 chip——end≥today 時前端 isPeriodExpired
    # 救不了（它只擋 end<today），chip 會帶著不可能的期間渲染。
    # 無年分支結構上不會反向（跨年規則強制 end 年＝start 年+1），不適用。
    assert resolve_period("2026-12-14~2025-01-01", TODAY) is None
    assert resolve_period("2027-01-01~2026-12-14", TODAY) is None
    assert resolve_period("2026-12-14~2026-01-03", TODAY) is None
    # 合法跨年（end 年較晚）不受影響
    assert resolve_period("2026-12-28~2027-01-03", TODAY) == (
        date(2026, 12, 28), date(2027, 1, 3))


def test_resolve_period_fullwidth_tilde():
    assert resolve_period("12/14～12/27", TODAY) == (date(2026, 12, 14), date(2026, 12, 27))


def test_format_period_same_year_and_cross_year():
    assert format_period(date(2026, 12, 14), date(2026, 12, 27)) == "2026-12-14 ~ 12/27"
    # 跨年 end 必須帶年（前端 parsePeriodEnd 對裸 M/D 錨定 start 年＝幽靈）
    assert format_period(date(2026, 12, 28), date(2027, 1, 3)) == "2026-12-28 ~ 2027/1/3"


# ------------------------------------------------------------------ refresh --
def _run(fake, prev_bake=None, today=TODAY):
    return refresh(prev_bake, fake.fetch_json, fake.fetch_text, today, delay=0)


def test_refresh_bakes_only_verified_deals():
    fake = FakeHero(pages={"Hero_Christmas": CHRISTMAS_PAGE, "Hero_Travel": TRAVEL_PAGE},
                    search=SEARCH_MIX)
    result, report = _run(fake)
    assert result is not None
    campaigns = result["bake"]["campaigns"]
    by_id = {c["tab_id"]: c for c in campaigns}
    # 耶誕：3 SKU 中只有 111136 驗證到優惠（222222 無優惠、333333 下架）
    assert by_id["hero-christmas"]["n_products"] == 1
    prod = by_id["hero-christmas"]["products"][0]
    assert prod == {"name": "3M 涼透被", "sku": 111136, "orig": 2499,
                    "promo": 1999, "discount": 500}
    assert by_id["hero-christmas"]["source"] == "hero"
    assert by_id["hero-christmas"]["period"] == "2026-12-14 ~ 12/27"
    assert by_id["hero-christmas"]["label"] == CHRISTMAS_TITLE
    assert by_id["hero-christmas"]["url"].endswith("/c/Hero_Christmas")
    # 跨年：444444 優惠烘入、555555 查無 → 1 筆
    assert by_id["hero-travel"]["n_products"] == 1
    # gaps 誠實記錄每筆未烘原因
    reasons = {(g["sku"], g["reason"]) for g in report["gaps"]}
    assert any("無線上優惠" in r for _, r in reasons)
    assert any("查無此 SKU" in r for _, r in reasons)
    assert [b["tab_id"] for b in report["baked"]] == ["hero-christmas", "hero-travel"]


def test_refresh_bake_is_backward_compatible():
    # tabs/price_types/source_date 等既有 keys 原樣保留（向後相容契約）
    prev = {"source": "Costco", "source_date": "2026-12-24",
            "price_types": {"online_only": {"label": "x"}},
            "tabs": [{"tab_id": "fy27p4-mvm2-w2", "products": []}]}
    fake = FakeHero(pages={"Hero_Christmas": CHRISTMAS_PAGE, "Hero_Travel": TRAVEL_PAGE},
                    search=SEARCH_MIX)
    result, _ = _run(fake, prev_bake=prev)
    bake = result["bake"]
    assert bake["tabs"] == prev["tabs"]
    assert bake["price_types"] == prev["price_types"]
    assert bake["source_date"] == prev["source_date"]  # hero 不改寫 MVM 的日期
    assert len(bake["campaigns"]) == 2


def test_refresh_no_period_page_not_baked():
    # 資格規則：無可解析期間 → 不烘＋記 log（即使頁有產品與優惠）
    page = _hero_page("常設頁", ["111136"], period="", banner=False)
    fake = FakeHero(home='<a href="/c/Hero_Permanent">x</a>',
                    pages={"Hero_Permanent": page}, search=SEARCH_MIX)
    result, report = _run(fake)
    assert result is None  # 無任何可烘活動 → abort（保留舊 artifacts）
    assert report["no_period"] == [{"hero_id": "Hero_Permanent",
                                    "tab_id": "hero-permanent"}]


def test_refresh_expired_campaign_not_baked():
    # 期間已結束（banner 說 10/1~10/7，今天 12/25）→ 不烘＋移除舊 entry
    page = _hero_page("過期活動", ["111136"], period="10/1~10/7")
    fake = FakeHero(home='<a href="/c/Hero_Old">x</a>', pages={"Hero_Old": page},
                    search=SEARCH_MIX)
    prev = {"campaigns": [{"tab_id": "hero-old", "label": "舊", "period": "x",
                           "products": [{"sku": 1}]}]}
    result, report = _run(fake, prev_bake=prev)
    assert result["bake"]["campaigns"] == []
    assert report["expired"] == [{"hero_id": "Hero_Old", "tab_id": "hero-old",
                                  "end": "2026-10-07"}]


def test_refresh_future_campaign_baked_with_year_carrying_period():
    # 未來場（12/28~1/3，今天 12/25）→ 烘入，period 的 end 帶年（跨年格式）
    page = _hero_page("跨年場", ["444444"], period="12/28~1/3")
    fake = FakeHero(home='<a href="/c/Hero_Ny">x</a>', pages={"Hero_Ny": page},
                    search=SEARCH_MIX)
    result, report = _run(fake)
    camp = result["bake"]["campaigns"][0]
    assert camp["period"] == "2026-12-28 ~ 2027/1/3"
    assert camp["n_products"] == 1


def test_refresh_zero_deal_page_not_baked():
    # 0 筆驗證優惠（例如量販折 price==basePrice）→ 不烘＋記 no_deals（不造 empty chip）
    page = _hero_page("量販場", ["222222"])
    fake = FakeHero(home='<a href="/c/Hero_Quan">x</a>', pages={"Hero_Quan": page},
                    search=SEARCH_MIX)
    result, report = _run(fake)
    assert result is None
    assert report["no_deals"] == [{"hero_id": "Hero_Quan", "tab_id": "hero-quan",
                                   "n_skus": 1}]
    assert report["gaps"][0]["reason"]  # 誠實記原因


# ------------------------------------------------------------- fail-safe ----
def test_refresh_home_fail_keeps_old_bake():
    # 首頁失敗 → abort（result None）＝保留舊 bake＋記 log，不紅排程
    fake = FakeHero(fail_home=True)
    result, report = _run(fake, prev_bake={"campaigns": [{"tab_id": "hero-x"}]})
    assert result is None
    assert "首頁抓取失敗" in report["abort"]


def test_refresh_no_hero_links_keeps_old_bake():
    fake = FakeHero(home="<html><body>沒有 hero 連結</body></html>")
    result, report = _run(fake, prev_bake={"campaigns": [{"tab_id": "hero-x"}]})
    assert result is None
    assert "無 Hero" in report["abort"]


def test_refresh_single_page_fail_keeps_that_page_old_entry():
    # 單頁瞬時失敗不影響他頁：失敗頁保留舊 entry（unresolved），他頁照常烘
    prev = {"campaigns": [
        {"tab_id": "hero-christmas", "label": "舊耶誕", "period": "2026-12-14 ~ 12/27",
         "products": [{"sku": 111136, "orig": 1, "promo": 1, "discount": 0}]},
    ]}
    fake = FakeHero(pages={"Hero_Travel": TRAVEL_PAGE},
                    fail_pages=frozenset(["Hero_Christmas"]), search=SEARCH_MIX)
    result, report = _run(fake, prev_bake=prev)
    by_id = {c["tab_id"]: c for c in result["bake"]["campaigns"]}
    assert by_id["hero-christmas"]["label"] == "舊耶誕"  # 舊 entry 原樣保留
    assert by_id["hero-travel"]["n_products"] == 1        # 他頁不受影響
    assert report["kept_unresolved"] == ["hero-christmas"]


def test_refresh_page_gone_removes_old_entry():
    # 確定性 404＝官方撤頁（#131 契約）→ 移除舊 entry
    prev = {"campaigns": [
        {"tab_id": "hero-christmas", "label": "舊", "period": "x", "products": []},
        {"tab_id": "hero-travel", "label": "旅", "period": "2026-12-14 ~ 12/27",
         "products": []},
    ]}
    fake = FakeHero(home='<a href="/c/Hero_Christmas">a</a><a href="/c/Hero_Travel">b</a>',
                    pages={"Hero_Travel": TRAVEL_PAGE},
                    gone_pages=frozenset(["Hero_Christmas"]), search=SEARCH_MIX)
    result, report = _run(fake, prev_bake=prev)
    ids = [c["tab_id"] for c in result["bake"]["campaigns"]]
    assert "hero-christmas" not in ids
    assert report["removed_gone"] == ["hero-christmas"]


def test_refresh_all_pages_fail_keeps_everything():
    # 全失敗 → 舊 entries 原樣保留（寫回＝無 diff，不 commit）
    prev = {"campaigns": [
        {"tab_id": "hero-christmas", "label": "舊", "period": "2026-12-14 ~ 12/27",
         "products": []},
        {"tab_id": "hero-travel", "label": "旅", "period": "2026-12-14 ~ 12/27",
         "products": []},
    ]}
    fake = FakeHero(fail_pages=frozenset(["Hero_Christmas", "Hero_Travel"]),
                    search=SEARCH_MIX)
    result, report = _run(fake, prev_bake=prev)
    assert result["bake"]["campaigns"] == prev["campaigns"]
    assert sorted(report["kept_unresolved"]) == ["hero-christmas", "hero-travel"]


def test_refresh_undiscovered_old_entry_kept():
    # 不在今日首頁輪播的舊 entry → 保留（前端依期間排除過期者；不主動縮水）
    prev = {"campaigns": [
        {"tab_id": "hero-gone-from-home", "label": "舊", "period": "2026-12-14 ~ 12/27",
         "products": []},
    ]}
    fake = FakeHero(pages={"Hero_Christmas": CHRISTMAS_PAGE, "Hero_Travel": TRAVEL_PAGE},
                    search=SEARCH_MIX)
    result, report = _run(fake, prev_bake=prev)
    ids = [c["tab_id"] for c in result["bake"]["campaigns"]]
    assert "hero-gone-from-home" in ids
    assert report["kept_undiscovered"] == ["hero-gone-from-home"]


def test_refresh_accepts_string_today():
    fake = FakeHero(pages={"Hero_Christmas": CHRISTMAS_PAGE, "Hero_Travel": TRAVEL_PAGE},
                    search=SEARCH_MIX)
    result, _ = refresh(None, fake.fetch_json, fake.fetch_text, "2026-12-25", delay=0)
    assert result["bake"]["campaigns"][0]["period"] == "2026-12-14 ~ 12/27"


# ------------------------------------------------------- refresh_hero.py ----
def test_refresh_hero_main_failsafe_on_corrupt_bake(tmp_path, monkeypatch, capsys):
    # corrupt bake（JSON 解析失敗）→ fail-safe：loudly warn、exit 0（不紅排程）
    bad = tmp_path / "mvm.json"
    bad.write_text("{ not-json", encoding="utf-8")
    monkeypatch.setattr(refresh_hero, "FRONTEND_BAKE", str(bad))
    monkeypatch.setattr(refresh_hero, "MVM_DIR", str(tmp_path / "hero"))
    monkeypatch.setattr(sys, "argv", ["refresh_hero.py", "--write-only"])
    assert refresh_hero.main() == 0
    assert "FAIL-SAFE" in capsys.readouterr().err