<script setup>
// MobileFilterSheet.vue — 共用篩選 bottom sheet（#84）。
//
// 三個行動分頁（特價/新品/全部）共用：scrim + drag handle + 標題/重設 +
// 條件 groups（chips 多選/單選、switch toggle）+ 套用按鈕（含預覽筆數）。
// 本組件只渲染與編輯 draft，不計算任何篩選數字——純函數在 lib/*-filters.js，
// 預覽筆數由呼叫端算好傳入（previewCount）。
//
// groups 格式：
//   [{ key, label, type: 'chips'|'switch', multiple?, hint?, options?: [{value,label}] }]
// value 格式：{ [key]: 陣列（多選）| 字串（單選）| 布林（switch） }
// 事件：update:value（編輯 draft）、reset（重設）、apply（套用）、close（關閉）。

import { ref, watch, nextTick } from 'vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '篩選' },
  groups: { type: Array, default: () => [] },
  value: { type: Object, default: () => ({}) },
  previewCount: { type: Number, default: 0 },
  note: { type: String, default: '' },
})

const emit = defineEmits(['update:value', 'reset', 'apply', 'close'])

const sheetEl = ref(null)

// 開啟時把焦點移進 sheet（無陷阱、無 lock scroll，維持與現有行動版一致的輕量做法）。
watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) nextTick(() => sheetEl.value && sheetEl.value.focus())
  },
)

function isActive(g, opt) {
  const cur = props.value[g.key]
  if (g.multiple) return Array.isArray(cur) && cur.includes(opt.value)
  return cur === opt.value
}

function isChecked(g) {
  return props.value[g.key] === true
}

function toggleChip(g, opt) {
  const cur = props.value[g.key]
  let next
  if (g.multiple) {
    const arr = Array.isArray(cur) ? cur.slice() : []
    const i = arr.indexOf(opt.value)
    if (i >= 0) arr.splice(i, 1)
    else arr.push(opt.value)
    next = arr
  } else {
    // 單選：再點同一個＝取消（回到預設）。
    next = cur === opt.value ? '' : opt.value
  }
  emit('update:value', { ...props.value, [g.key]: next })
}

function toggleSwitch(g) {
  emit('update:value', { ...props.value, [g.key]: !isChecked(g) })
}
</script>

<template>
  <div v-if="open" class="fs-root" @keydown.esc="emit('close')">
    <div class="fs-scrim" @click="emit('close')"></div>
    <div
      ref="sheetEl"
      class="fs-sheet"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
      tabindex="-1"
    >
      <div class="fs-handle" aria-hidden="true"></div>
      <div class="fs-head">
        <h3 class="fs-title">{{ title }}</h3>
        <button type="button" class="fs-reset" @click="emit('reset')">重設</button>
      </div>
      <div class="fs-body">
        <section v-for="g in groups" :key="g.key" class="fs-group">
          <div class="fs-glabel">{{ g.label }}</div>
          <div v-if="g.type === 'switch'" class="fs-row">
            <div v-if="g.hint" class="fs-rhint">{{ g.hint }}</div>
            <button
              type="button"
              class="fs-sw"
              role="switch"
              :aria-checked="isChecked(g)"
              :aria-label="g.label"
              @click="toggleSwitch(g)"
            >
              <span class="fs-track" :class="{ 'is-on': isChecked(g) }">
                <span class="fs-knob"></span>
              </span>
            </button>
          </div>
          <div v-else class="fs-chips">
            <button
              v-for="opt in g.options"
              :key="opt.value"
              type="button"
              class="fs-chip"
              :class="{ 'is-active': isActive(g, opt) }"
              :aria-pressed="isActive(g, opt)"
              @click="toggleChip(g, opt)"
            >
              {{ opt.label }}
            </button>
          </div>
        </section>
        <p v-if="note" class="fs-note">{{ note }}</p>
      </div>
      <div class="fs-foot">
        <button type="button" class="fs-apply" @click="emit('apply')">
          套用篩選 · 預覽 {{ previewCount }} 筆
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 全部用 style.css 的 --m-* tokens，無 raw hex（CSS token guard）。 */
.fs-root {
  position: fixed;
  inset: 0;
  z-index: 60;
}
.fs-scrim {
  position: absolute;
  inset: 0;
  background: var(--m-overlay);
}
.fs-sheet {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  max-height: 82vh;
  background: var(--m-card);
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  box-shadow: 0 -8px 24px var(--m-shadow);
  outline: none;
}
.fs-handle {
  flex: 0 0 auto;
  width: 36px;
  height: 4px;
  margin: var(--sp-2) auto 0;
  border-radius: var(--radius-pill);
  background: var(--m-hairline);
}
.fs-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-4) var(--sp-1);
}
.fs-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  color: var(--m-ink);
}
.fs-reset {
  background: none;
  border: none;
  padding: var(--sp-1) var(--sp-2);
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--m-brand);
  cursor: pointer;
}
.fs-reset:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
  border-radius: var(--radius);
}
.fs-body {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 0 var(--sp-4);
}
.fs-group {
  padding: var(--sp-2) 0;
  border-bottom: 1px solid var(--m-hairline);
}
.fs-group:last-of-type {
  border-bottom: none;
}
.fs-glabel {
  margin-bottom: var(--sp-2);
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--m-ink-3);
}
.fs-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
}
.fs-chip {
  min-height: 44px;
  padding: var(--sp-1) var(--sp-3);
  border: 1px solid var(--m-hairline);
  border-radius: var(--radius-pill);
  background: var(--m-card);
  color: var(--m-ink-2);
  font-size: 0.85rem;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s, color 0.15s;
}
.fs-chip.is-active {
  background: var(--m-brand);
  border-color: var(--m-brand);
  color: var(--m-brand-ink);
  font-weight: 600;
}
.fs-chip:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}
.fs-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
}
.fs-rhint {
  font-size: 0.8rem;
  color: var(--m-ink-3);
}
/* switch 按鈕本身 44px 觸控目標，視覺軌道在裡面。 */
.fs-sw {
  flex: 0 0 auto;
  width: 44px;
  height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: none;
  border: none;
  padding: 0;
  cursor: pointer;
}
.fs-sw:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
  border-radius: var(--radius);
}
.fs-track {
  display: inline-flex;
  align-items: center;
  width: 40px;
  height: 23px;
  padding: 2px;
  border-radius: var(--radius-pill);
  background: var(--m-toggle-bg);
  transition: background 0.15s;
}
.fs-track.is-on {
  background: var(--m-toggle-active);
  justify-content: flex-end;
}
.fs-knob {
  width: 19px;
  height: 19px;
  border-radius: 50%;
  background: var(--m-card);
  box-shadow: 0 1px 2px var(--m-shadow);
}
.fs-note {
  margin: var(--sp-2) 0 0;
  font-size: 0.75rem;
  line-height: 1.5;
  color: var(--m-ink-3);
}
.fs-foot {
  flex: 0 0 auto;
  padding: var(--sp-2) var(--sp-4) calc(var(--sp-3) + env(safe-area-inset-bottom, 0px));
}
.fs-apply {
  width: 100%;
  min-height: 44px;
  border: none;
  border-radius: var(--radius);
  background: var(--m-brand);
  color: var(--m-brand-ink);
  font-size: 0.9rem;
  font-weight: 700;
  cursor: pointer;
  transition: opacity 0.15s;
}
.fs-apply:active {
  opacity: 0.85;
}
.fs-apply:focus-visible {
  outline: 2px solid var(--m-brand);
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  .fs-chip,
  .fs-track,
  .fs-apply {
    transition: none;
  }
}
</style>