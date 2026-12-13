<script setup>
// NotifySheet.vue — #94 通知中心 v1: the 通知 bottom sheet.
//
// Renders the derived notification events (lib/notify.js) as a warm floating
// sheet above the tab bar: header (通知 + 全部標為已讀), the event rows
// (44px thumb placeholder + name + chip/amount + meta date + unread dot), or
// the honest empty state (沒有新通知 + 前往追蹤). The component is a pure
// VIEW — it computes nothing and touches no storage; MobileApp owns the
// events (with the unread flag layered from the read set) and the storage
// calls, and this sheet only emits intents: close / open / mark-all / go-watch.
//
// Motion (#94, design-confirmed): the sheet slides up (translateY 115%→0,
// 480ms cubic-bezier(0.32,0.72,0,1)), the scrim fades in (320ms ease), and
// the rows stagger in (140/200/260ms delays, 320ms fade + translateY(14px)→0
// via @starting-style so rows are visible-by-default at rest — the sloplint
// floor). The .play class is added on the next animation frame after mount so
// the sheet/scrim transitions actually run (a bare v-if mount would otherwise
// render the final state with no motion).
// prefers-reduced-motion is guarded here explicitly (the sheet also inherits
// the repo-wide wildcard guard in style.css).
//
// Colours resolve ONLY through the warm token scope var(--m-*) — no raw hex
// (sloplint gate 48 / the CI css-token guard). All buttons carry type="button".

import { ref, onMounted, nextTick } from 'vue'
import MobileIcon from './MobileIcon.vue'

const props = defineProps({
  // Derived events, each { id, sku, name, type, amountText, dateText, unread }.
  events: { type: Array, default: () => [] },
})

const emit = defineEmits(['close', 'open', 'mark-all', 'go-watch'])

// The chip label per event type (one map, so the template never branches on
// a raw type string).
const CHIP_LABELS = { hit: '觸及目標', drop: '顯著降價', low: '歷史新低' }

function chipLabel(type) {
  return CHIP_LABELS[type] || '通知'
}

const sheetEl = ref(null)
// Flipped one frame after mount → the slide/fade/stagger transitions run.
const play = ref(false)

onMounted(() => {
  // Focus the sheet so keyboard/AT users land inside the dialog (same
  // lightweight approach as MobileFilterSheet — no focus trap, no scroll lock).
  nextTick(() => sheetEl.value && sheetEl.value.focus())
  // rAF (with a timeout fallback for environments without it) so the initial
  // pre-play styles are committed before the .play class flips the state.
  const start = () => {
    play.value = true
  }
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(start)
  else setTimeout(start, 16)
})
</script>

<template>
  <div class="ns-root" @keydown.esc="emit('close')">
    <div class="ns-scrim" :class="{ play }" @click="emit('close')"></div>
    <div
      ref="sheetEl"
      class="ns-sheet"
      :class="{ play }"
      role="dialog"
      aria-modal="true"
      aria-label="通知"
      tabindex="-1"
    >
      <div class="ns-head">
        <h3 class="ns-title">通知</h3>
        <button
          v-if="events.length"
          type="button"
          class="ns-markall"
          @click="emit('mark-all')"
        >
          全部標為已讀
        </button>
      </div>

      <!-- event rows -->
      <div v-if="events.length" class="ns-list">
        <button
          v-for="ev in events"
          :key="ev.id"
          type="button"
          class="ns-row"
          :class="{ 'is-read': ev.unread === false }"
          @click="emit('open', ev)"
        >
          <span class="ns-thumb" aria-hidden="true">
            <MobileIcon name="tag" :size="20" />
          </span>
          <span class="ns-body">
            <span class="ns-name">{{ ev.name || 'N/A' }}</span>
            <span class="ns-amount">
              <span class="ns-chip" :class="`is-${ev.type}`">{{ chipLabel(ev.type) }}</span>
              <span v-if="ev.amountText" class="ns-money">{{ ev.amountText }}</span>
            </span>
            <span v-if="ev.dateText" class="ns-meta">{{ ev.dateText }}</span>
          </span>
          <span v-if="ev.unread" class="ns-dot" aria-hidden="true"></span>
        </button>
      </div>

      <!-- honest empty state -->
      <div v-else class="ns-empty">
        <span class="ns-empty-ico" aria-hidden="true">
          <MobileIcon name="bell" :size="28" />
        </span>
        <p class="ns-empty-title">沒有新通知</p>
        <p class="ns-empty-sub">追蹤商品的降價與觸及目標提醒會自動出現在這裡</p>
        <button type="button" class="ns-empty-cta" @click="emit('go-watch')">
          前往追蹤
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* the fixed layer: scrim + floating sheet, above the tab bar (z 60, same as
   MobileFilterSheet; the #92 toast at z 80 stays on top of both) */
.ns-root {
  position: fixed;
  inset: 0;
  z-index: 60;
}

/* warm scrim — the SAME token as the bottom sheets (rgba(43,38,34,0.45)) */
.ns-scrim {
  position: absolute;
  inset: 0;
  background: var(--m-overlay);
  opacity: 0;
  transition: opacity 320ms ease;
}
.ns-scrim.play {
  opacity: 1;
}

/* the sheet floats 74px above the viewport bottom (clear of the tab bar),
   12px side gutters, 16px radius; slides up from below on .play */
.ns-sheet {
  position: absolute;
  bottom: 74px;
  left: 12px;
  right: 12px;
  max-height: min(60vh, 480px);
  display: flex;
  flex-direction: column;
  background: var(--m-card);
  border-radius: var(--radius-lg);
  box-shadow: var(--m-shadow);
  transform: translateY(115%);
  transition: transform 480ms cubic-bezier(0.32, 0.72, 0, 1);
  overflow: hidden;
  outline: none;
}
.ns-sheet.play {
  transform: translateY(0);
}

/* header: 通知 + 全部標為已讀 (brand red, borderless) */
.ns-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);
  padding: var(--sp-4) var(--sp-4) var(--sp-2);
}
.ns-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  color: var(--m-ink);
}
.ns-markall {
  border: none;
  background: transparent;
  color: var(--m-brand);
  font-family: var(--font-sans);
  font-size: 0.82rem;
  font-weight: 700;
  cursor: pointer;
  min-height: 32px;
  padding: 0 var(--sp-2);
}
.ns-markall:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}

/* the event list scrolls inside the sheet */
.ns-list {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 0 var(--sp-2) var(--sp-2);
}

/* one row = thumb placeholder + body + unread dot; a <button> so rows are
   keyboard-reachable. Rows animate in via @starting-style (visible-by-default
   at rest — the sloplint "no script-gated visibility" floor), staggering with
   140/200/260ms delays on the first three rows. */
.ns-row {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  width: 100%;
  min-height: 60px;
  padding: var(--sp-2) var(--sp-3);
  border: none;
  background: transparent;
  border-radius: var(--radius);
  cursor: pointer;
  text-align: left;
  font-family: var(--font-sans);
  transition:
    opacity 320ms ease,
    transform 320ms ease;
}
.ns-row:nth-child(1) {
  transition-delay: 140ms;
}
.ns-row:nth-child(2) {
  transition-delay: 200ms;
}
.ns-row:nth-child(3) {
  transition-delay: 260ms;
}
/* read rows: dimmed (no red dot — the dot is v-if'd on unread) */
.ns-row.is-read {
  opacity: 0.62;
}
@starting-style {
  .ns-row {
    opacity: 0;
    transform: translateY(14px);
  }
}
.ns-row:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: -2px;
}

/* 44px square thumb placeholder (warm --m-soft, no image yet — honest) */
.ns-thumb {
  flex: 0 0 auto;
  width: 44px;
  height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-sm);
  background: var(--m-soft);
  color: var(--m-muted);
}

.ns-body {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
/* name: single line, ellipsis */
.ns-name {
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--m-ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ns-amount {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  min-width: 0;
}
/* type chip — token colours only: hit=save red, drop=zhe blue, low=green */
.ns-chip {
  flex: 0 0 auto;
  padding: 1px var(--sp-2);
  border-radius: var(--radius-pill);
  font-size: 0.68rem;
  font-weight: 700;
  background: var(--m-chip-bg);
  color: var(--m-chip-ink);
}
.ns-chip.is-hit {
  background: var(--m-save-bg);
  color: var(--m-save-ink);
}
.ns-chip.is-drop {
  background: var(--m-zhe-bg);
  color: var(--m-zhe-ink);
}
.ns-chip.is-low {
  background: var(--m-low-bg);
  color: var(--m-low-ink);
}
.ns-money {
  min-width: 0;
  font-size: 0.78rem;
  color: var(--m-ink-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* meta date line (hidden entirely when dateText is '' — honest) */
.ns-meta {
  font-size: 0.7rem;
  color: var(--m-muted);
}

/* unread red dot (8px) */
.ns-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--m-price);
}

/* empty state: bell + copy + 前往追蹤 CTA */
.ns-empty {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-5) var(--sp-4) var(--sp-5);
  text-align: center;
}
.ns-empty-ico {
  width: 56px;
  height: 56px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-lg);
  background: var(--m-soft);
  color: var(--m-muted);
}
.ns-empty-title {
  margin: 0;
  font-size: 0.95rem;
  font-weight: 700;
  color: var(--m-ink);
}
.ns-empty-sub {
  margin: 0;
  font-size: 0.78rem;
  color: var(--m-muted);
}
.ns-empty-cta {
  margin-top: var(--sp-2);
  min-height: 44px;
  padding: 0 var(--sp-5);
  border: none;
  border-radius: var(--radius-pill);
  background: var(--m-brand);
  color: var(--m-brand-ink);
  font-family: var(--font-sans);
  font-size: 0.85rem;
  font-weight: 700;
  cursor: pointer;
}
.ns-empty-cta:focus-visible {
  outline: 2px solid var(--m-ink);
  outline-offset: 2px;
}

/* #94 a11y: under prefers-reduced-motion the sheet/scrim/rows appear
   INSTANTLY (the repo-wide wildcard guard in style.css already forces
   transition-duration 0.001ms — this block makes the sheet's own contract
   explicit and self-contained, and zeroes the stagger delays too). */
@media (prefers-reduced-motion: reduce) {
  .ns-scrim,
  .ns-sheet,
  .ns-row {
    transition-duration: 0.001ms;
    transition-delay: 0ms;
  }
}
</style>