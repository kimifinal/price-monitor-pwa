// MobileFilterSheet.vue 的元件測試（#84）：渲染、draft 編輯事件、重設/套用/關閉。
import { mount } from '@vue/test-utils'
import { describe, it, expect } from 'vitest'
import MobileFilterSheet from '../../src/components/mobile/MobileFilterSheet.vue'

const groups = [
  {
    key: 'cats',
    label: '類別',
    type: 'chips',
    multiple: true,
    options: [
      { value: 'food', label: '食品' },
      { value: 'home', label: '家清' },
    ],
  },
  {
    key: 'sort',
    label: '排序',
    type: 'chips',
    options: [{ value: 'discount', label: '折扣深→淺' }],
  },
  {
    key: 'onlySale',
    label: '只顯示有特價',
    type: 'switch',
    hint: 'hint 文字',
  },
]
const value = () => ({ cats: ['food'], sort: '', onlySale: false })

function mountSheet(overrides = {}) {
  return mount(MobileFilterSheet, {
    props: {
      open: true,
      title: '篩選特價',
      groups,
      value: value(),
      previewCount: 42,
      ...overrides,
    },
  })
}

describe('MobileFilterSheet', () => {
  it('open=false → 不渲染', () => {
    const w = mountSheet({ open: false })
    expect(w.find('.fs-root').exists()).toBe(false)
  })
  it('open=true → 標題、groups、預覽筆數、dialog 角色', () => {
    const w = mountSheet()
    expect(w.find('.fs-title').text()).toBe('篩選特價')
    expect(w.findAll('.fs-chip').length).toBe(3)
    expect(w.find('.fs-apply').text()).toContain('42')
    expect(w.find('[role="dialog"]').exists()).toBe(true)
  })
  it('多選 chip：點擊加入/再點移除，emit update:value', async () => {
    const w = mountSheet()
    await w.findAll('.fs-chip')[1].trigger('click') // 家清：加入
    expect(w.emitted('update:value').at(-1)[0]).toEqual({
      cats: ['food', 'home'],
      sort: '',
      onlySale: false,
    })
    await w.setProps({ value: { cats: ['food', 'home'], sort: '', onlySale: false } })
    await w.findAll('.fs-chip')[0].trigger('click') // 食品：移除
    expect(w.emitted('update:value').at(-1)[0]).toEqual({
      cats: ['home'],
      sort: '',
      onlySale: false,
    })
  })
  it('單選 chip：設定值；再點同一個＝取消', async () => {
    const w = mountSheet()
    await w.findAll('.fs-chip')[2].trigger('click') // 排序：折扣深→淺
    expect(w.emitted('update:value').at(-1)[0]).toEqual({
      cats: ['food'],
      sort: 'discount',
      onlySale: false,
    })
    await w.setProps({ value: { cats: ['food'], sort: 'discount', onlySale: false } })
    await w.findAll('.fs-chip')[2].trigger('click')
    expect(w.emitted('update:value').at(-1)[0]).toEqual({
      cats: ['food'],
      sort: '',
      onlySale: false,
    })
  })
  it('switch：aria-checked 跟 value；點擊 flip 並 emit', async () => {
    const w = mountSheet()
    expect(w.find('.fs-sw').attributes('aria-checked')).toBe('false')
    await w.find('.fs-sw').trigger('click')
    expect(w.emitted('update:value').at(-1)[0]).toEqual({
      cats: ['food'],
      sort: '',
      onlySale: true,
    })
    await w.setProps({ value: { cats: ['food'], sort: '', onlySale: true } })
    expect(w.find('.fs-sw').attributes('aria-checked')).toBe('true')
  })
  it('重設 emit reset；套用 emit apply；scrim/Esc emit close', async () => {
    const w = mountSheet()
    await w.find('.fs-reset').trigger('click')
    expect(w.emitted('reset')).toHaveLength(1)
    await w.find('.fs-apply').trigger('click')
    expect(w.emitted('apply')).toHaveLength(1)
    await w.find('.fs-scrim').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    await w.find('.fs-root').trigger('keydown.esc')
    expect(w.emitted('close')).toHaveLength(2)
  })
})