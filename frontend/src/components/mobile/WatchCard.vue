<script setup>
// WatchCard.vue — the 追蹤 (Watch) tab's per-item card (#64, mockup B).
//
// A warm card for ONE watched sku, mirroring `watch-tab-v1.html`:
//   wtop  — [category · 通知] ........... [bell] [heart]
//   wname — the product name
//   wprice— 現價 $X  目標 $Y · <verdict>   + a 到價 progress bar
//   wfoot — 一年最低 $L · MM/DD · 歷史 N 筆   [查看] [調整目標]
//   wtrend— 展開走勢 ▾  → a collapsible sparkline panel (DEFAULT COLLAPSED)
//
// The card is DUMB: it renders a flat, enriched item (built by WatchMobile) and
// emits intent events — `view` (open the detail), `adjust` (open the 調整目標
// bottom sheet), `untrack` (the heart → confirm → snackbar, handled by
// WatchMobile), and `toggle` (expand/collapse the sparkline). No number is
// computed here: the enrichment (verdict / progress / target text / sparkline
// path) is done upstream so the template only binds.
//
// Colours resolve ONLY through the warm token scope var(--m-*) (declared on
// .mobile-app) / the shared --sp-* + --radius* — no raw hex (sloplint gate 48 /
// the CI css-token guard). Icons are MobileIcon line-icons (gate 30a: no emoji).
// Null-safe figures read "N/A", never an em-dash (gate 19).
import MobileIcon from './MobileIcon.vue'
import { formatTWD } from '../../lib/format.js'

const props = defineProps({
  // The enriched watchlist item (WatchMobile builds it):
  //   { sku, name, cat, current, target, targetText, hit, progress,
  //     verdict: { text, level }, series, spark, low, high, points }
  item: { type: Object, required: true },
  // Whether this card's sparkline is expanded (lifted to WatchMobile so the
  // toggle state survives a re-render). Default collapsed.
  expanded: { type: Boolean, default: false },
})

const emit = defineEmits(['view', 'adjust', 'untrack', 'toggle'])

// The verdict colour resolves through the token SSOT (one mapping, no per-card
// hex): 划算/回落 (good) → --m-good; 接近高點 (warn) → --m-warn; 平穩/無紀錄
// (muted) → --m-ink-3 (the warm tertiary, the "平穩 / 無歷史 verdict 中性色").
const verdictColor = () => {
  const level = props.item?.verdict?.level
  if (level === 'good') return 'var(--m-good)'
  if (level === 'warn') return 'var(--m-warn)'
  return 'var(--m-ink-3)'
}

// A null/absent figure reads "N/A" (gate 19), never an em-dash. Money groups
// through formatTWD (the TWD SSOT, gate 40 / #25) with a "$" prefix — matching
// every other mobile card, not a local toLocaleString.
const money = (n) => (n == null ? 'N/A' : '$' + formatTWD(n))

// Toggle the sparkline. `expanded` is the single source of truth (owned by
// WatchMobile); the toggle only flips it.
function toggle() {
  emit('toggle', props.item.sku)
}
</script>

<template>
  <article class="w-card" :class="{ 'is-hit': item.hit }" :data-sku="item.sku">
    <!-- wtop: category · 通知 (left) ...... bell + heart (right) -->
    <div class="wtop">
      <span v-if="item.cat" class="w-cat">{{ item.cat }}</span>
      <span v-else class="w-cat w-cat--muted">追蹤中</span>
      <span class="w-ico-row">
        <!-- bell = 通知 is always on for a tracked item (decorative indicator) -->
        <MobileIcon
          name="bell"
          :size="16"
          class="w-ico"
          title="有到價通知"
        />
        <!-- heart = 取消追蹤 entry（確認 + snackbar 由 WatchMobile 處理）。
             追蹤頁的每張卡都已在清單內，所以 heart 恆為「已追蹤」紅色態：
             直接鏡像 CatalogProductCard 的 .m-heart.is-wished SSOT
             （color + .m-ico fill/stroke = var(--m-price)），如上方樣式區註解。 -->
        <button
          type="button"
          class="w-ico-btn w-heart"
          aria-pressed="true"
          :aria-label="`取消追蹤 ${item.name || ''}`"
          @click="emit('untrack', item, $event)"
        >
          <MobileIcon name="heart" :size="18" title="" />
        </button>
      </span>
    </div>

    <!-- wname: product name -->
    <p class="wname">{{ item.name || 'N/A' }}</p>

    <!-- wprice: 現價 + 目標 + verdict + 到價 progress bar -->
    <div class="wprice">
      <div class="wp-line">
        <span class="wp-now">現價 {{ money(item.current) }}</span>
        <span class="wp-target">{{ item.targetText }}</span>
        <span class="wp-verdict" :style="{ color: verdictColor() }">
          · {{ item.verdict?.text || 'N/A' }}
        </span>
      </div>
      <div class="wp-bar" role="progressbar" :aria-valuenow="item.progress" aria-valuemin="0" aria-valuemax="100">
        <div
          class="wp-bar-fill"
          :class="{ 'is-good': item.hit }"
          :style="{ width: item.progress + '%' }"
        />
      </div>
    </div>

    <!-- wfoot: 一年最低 · 最後更新 · 歷史 N 筆 ... [查看] [調整目標] -->
    <div class="wfoot">
      <p class="wmeta">
        一年最低 {{ money(item.low) }} · {{ item.points }} 筆歷史
      </p>
      <div class="w-actions">
        <button type="button" class="w-btn" @click="emit('view', item)">查看</button>
        <button type="button" class="w-btn w-btn--adjust" @click="emit('adjust', item)">
          調整目標
        </button>
      </div>
    </div>

    <!-- wtrend: collapsible sparkline (DEFAULT COLLAPSED; point 4) -->
    <div class="wtrend">
      <button type="button" class="w-trend-toggle" :aria-expanded="expanded" @click="toggle">
        {{ expanded ? '摺起走勢 ▴' : '展開走勢 ▾' }}
      </button>
      <div v-if="expanded" class="w-trend-panel">
        <svg
          v-if="item.spark"
          class="w-spark"
          viewBox="0 0 100 28"
          preserveAspectRatio="none"
          role="img"
          :aria-label="`${item.name} 的價格走勢`"
        >
          <path :d="item.spark" class="w-spark-path" :class="{ 'is-good': item.verdict?.level === 'good' }" />
        </svg>
        <p v-else class="w-spark-empty">尚無走勢紀錄</p>
      </div>
    </div>
  </article>
</template>

<style scoped>
/* One card per watched sku. Colours via var(--m-*) / spacing via var(--sp-*)
 * / radius via var(--radius*) — no raw hex (gate 48). */
.w-card {
  background: var(--m-card);
  border: 1px solid var(--m-hairline);
  border-radius: var(--radius-lg);
  padding: var(--sp-3) var(--sp-4);
  box-shadow: var(--m-shadow);
}

/* wtop: category + the bell/heart action row */
.wtop {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.w-cat {
  font-size: 0.7rem;
  font-weight: 600;
  color: var(--m-ink-2);
}
.w-cat--muted {
  color: var(--m-muted);
}
.w-ico-row {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-2);
}
.w-ico {
  color: var(--m-ink-3);
}
.w-ico-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--m-muted);
  cursor: pointer;
  transition: color 0.15s, background 0.15s;
}
.w-ico-btn:hover {
  color: var(--m-brand);
  background: var(--m-soft);
}
.w-ico-btn:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}

/* #83 修正 1：WatchCard 只用在追蹤分頁，每一張卡都已在追蹤清單內，
 * 所以 heart 恆渲染「已追蹤」紅色態 — 直接鏡像 CatalogProductCard 的
 * .m-heart.is-wished SSOT（color + .m-ico fill/stroke = var(--m-price)），
 * 不需要 wished 條件類別。 */
.w-heart {
  color: var(--m-price);
}
.w-heart .m-ico {
  fill: var(--m-price);
  stroke: var(--m-price);
}
.w-heart:hover {
  color: var(--m-price);
  background: var(--m-soft);
}

/* wname: product title */
.wname {
  margin: var(--sp-2) 0 0;
  font-size: 1rem;
  font-weight: 700;
  color: var(--m-ink);
  line-height: 1.3;
}

/* wprice: 現價 + 目標 + verdict + the 到價 progress bar */
.wprice {
  margin-top: var(--sp-2);
}
.wp-line {
  display: flex;
  align-items: baseline;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
.wp-now {
  font-size: 0.95rem;
  font-weight: 700;
  color: var(--m-ink);
}
.wp-target {
  font-size: 0.8rem;
  color: var(--m-ink-2);
}
.wp-verdict {
  font-size: 0.78rem;
  font-weight: 600;
}
.wp-bar {
  margin-top: var(--sp-2);
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--m-toggle-bg);
  overflow: hidden;
}
.wp-bar-fill {
  height: 100%;
  border-radius: var(--radius-pill);
  background: var(--m-brand);
}
.wp-bar-fill.is-good {
  background: var(--m-good);
}

/* wfoot: meta + the two action buttons */
.wfoot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  margin-top: var(--sp-3);
}
.wmeta {
  margin: 0;
  font-size: 0.72rem;
  color: var(--m-muted);
}
.w-actions {
  display: inline-flex;
  gap: var(--sp-2);
}
.w-btn {
  padding: var(--sp-1) var(--sp-3);
  border: 1px solid var(--m-hairline);
  border-radius: var(--radius-pill);
  background: var(--m-card);
  color: var(--m-ink-2);
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  font-family: var(--font-sans);
  transition: color 0.15s, border-color 0.15s, background 0.15s;
}
.w-btn:hover {
  color: var(--m-ink);
  border-color: var(--m-ink-3);
}
.w-btn--adjust {
  background: var(--m-soft);
  color: var(--m-brand);
  border-color: transparent;
}
.w-btn--adjust:hover {
  background: var(--m-save-bg);
  color: var(--m-brand-ink);
}
.w-btn:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}

/* wtrend: the collapsible sparkline (default collapsed — point 4) */
.wtrend {
  margin-top: var(--sp-3);
  border-top: 1px solid var(--m-hairline);
  padding-top: var(--sp-2);
}
.w-trend-toggle {
  border: none;
  background: transparent;
  color: var(--m-muted);
  font-size: 0.74rem;
  cursor: pointer;
  font-family: var(--font-sans);
  padding: 0;
}
.w-trend-toggle:hover {
  color: var(--m-brand);
}
.w-trend-toggle:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}
.w-trend-panel {
  margin-top: var(--sp-2);
}
.w-spark {
  width: 100%;
  height: 40px;
  display: block;
}
.w-spark-path {
  fill: none;
  stroke: var(--m-ink-3);
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
}
.w-spark-path.is-good {
  stroke: var(--m-good);
}
.w-spark-empty {
  margin: 0;
  font-size: 0.74rem;
  color: var(--m-muted);
}

/* hit state: a subtle good-tint on the card border when 到價 */
.w-card.is-hit {
  border-color: var(--m-good);
}
</style>
