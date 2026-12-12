<script setup>
// MobileIcon.vue — the warm mobile shell's LINE-icon vocabulary (#49 案 B).
//
// Self-contained (a separate file, NOT the dark SectionIcon SSOT which #40 owns),
// so the mobile shell can ship its own glyphs (home / tag / heart / grid / user /
// funnel / search / bell / box) without touching a dark component. Same contract
// as SectionIcon: stroke = currentColor so an icon inherits the colour its parent
// already paints (the nav tab tints var(--m-brand) when active, the heart fills
// var(--m-price) when wished), a single <path> per glyph (no emoji — gate 30a),
// and role="img"/aria-label (or aria-hidden when decorative) so gate 33 stays
// green. A new glyph is one PATHS entry.
import { computed } from 'vue'

const props = defineProps({
  name: { type: String, required: true },
  // spoken label; '' (default) makes the icon decorative (aria-hidden)
  title: { type: String, default: '' },
  size: { type: [Number, String], default: 22 },
})

// 24x24 stroke-only geometry (single <path>; multi-shape glyphs use M subpaths).
const PATHS = {
  home: 'M3 10.5 12 3l9 7.5 M5 9.4V21h14V9.4 M9.5 21v-6h5v6',
  tag: 'M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L3 13V3h10l7.59 7.59a2 2 0 0 1 0 2.83Z M7.5 7.5h.01',
  heart:
    'M12 20s-7-4.55-7-9.8A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 7 3.2C19 15.45 12 20 12 20Z',
  grid: 'M4 4h6.5v6.5H4Z M13.5 4H20v6.5h-6.5Z M4 13.5h6.5V20H4Z M13.5 13.5H20V20h-6.5Z',
  user: 'M12 4a3.5 3.5 0 1 0 0 7 3.5 3.5 0 1 0 0-7 M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6',
  funnel: 'M3.5 5h17 M6 9.5h12 M9.5 14h5 M5 18.5h14 M8.5 18.5 10 14h4l1.5 4.5',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 1 0 0-14 M20.5 20.5 16.3 16.3',
  bell: 'M6 8a6 6 0 0 1 12 0c0 5.5 2.5 7.5 3.5 8.5H2.5C3.5 15.5 6 13.5 6 8Z M9.5 20a2.5 2.5 0 0 0 5 0',
  box: 'M12 3 4 7v10l8 4 8-4V7z M4 7l8 4 8-4 M12 11v10',
  // #53 商品詳情頁 glyphs — all single-<path> line-icons (the mockup's sun/gem
  // title, the 賣場 store + 線上 globe section icons, the share / 到官網外連 / 返回).
  // A circle is folded into its `d` as a full-arc subpath (M…a r r 0 1 0 .01 0),
  // so the single-<path> contract + "no emoji" gate (30a) both stay intact.
  back: 'M15 18l-6-6 6-6',
  sun: 'M12 3v3M12 18v3M3 12h3M18 12h3M12 7a5 5 0 1 0 0.01 0',
  share: 'M12 15V3M8 7l4-4 4 4M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7',
  store:
    'M3 9l1.5-5h15L21 9M3 9h18M3 9v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9M8 21v-6h8v6',
  globe:
    'M12 2a10 10 0 1 0 0.01 0M2 12h20M12 2c-5 5-5 15 0 20M12 2c5 5 5 15 0 20',
  external: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3',
  // #48 — 新品分頁 glyph: a 4-point "spark" (freshness / new-arrival). Single
  // <path> line-icon, no emoji (gate 30a).
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z',
  // #66 我的 tab glyphs — single-<path> line-icons (the 5 row icons + the chevron),
  // stroke-only so the profile rows stay emoji-free (gate 30a).
  download: 'M12 15V4 M8 8l4-4 4 4 M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3',
  upload: 'M12 4v11 M8 11l4 4 4-4 M4 19h16',
  alert: 'M12 3l9 16H3z M12 10v4 M12 16.5h.01',
  database: 'M5 6a7 3 0 1 0 14 0 7 3 0 1 0 -14 0 M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6 M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3',
  'wifi-off': 'M3 3l18 18 M8.5 16.5a5 5 0 0 1 7 0 M5 12.5a10 10 0 0 1 3.5-2.2 M19 12.5a10 10 0 0 0-4-2.6',
  chev: 'M9 6l6 6-6 6',
  // #83 D4 — Snackbar 的 × 關閉 glyph：單一 <path>、以 M 子路徑畫兩筆交叉線，
  // gate 30a（single <path>、no emoji）維持不破。
  close: 'M6 6l12 12 M18 6L6 18',
  // #86 — 追蹤分頁「新增追蹤」＋ glyph：單一 <path>、兩筆 M 子路徑畫十字，
  // 與 mockup watch-add-v1 的 M12 5v14M5 12h14 一致（single <path> 契約不破）。
  plus: 'M12 5v14 M5 12h14',
}

const d = computed(() => PATHS[props.name] || PATHS.tag)
const deco = computed(() => props.title === '' || props.title == null)
</script>

<template>
  <svg
    class="m-ico"
    :class="`m-ico--${name}`"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    role="img"
    :aria-label="props.title || undefined"
    :aria-hidden="deco ? 'true' : undefined"
  >
    <path :d="d" />
  </svg>
</template>

<style>
/* The icons ride the shared token SSOT's spacing; colour is inherited via
 * currentColor (the parent sets var(--m-*) / var(--m-brand)), so no hex here. */
.m-ico {
  display: inline-block;
  vertical-align: middle;
  flex: 0 0 auto;
}
</style>
