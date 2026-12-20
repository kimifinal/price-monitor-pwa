import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import App from '../../src/App.vue'

// #103 — shell choice: a FIRST open with no stored pick follows the viewport
// (matchMedia "(max-width: 768px)"); a manual toggle/exit persists the choice
// and wins on every later open. jsdom's matchMedia never matches, so each test
// stubs it before mounting.

const KEY = 'price-monitor:shell'
let wrapper = null
const origMatchMedia = window.matchMedia

function stubMatchMedia(matches) {
  window.matchMedia = (q) => ({
    matches: q === '(max-width: 768px)' && matches,
    media: q,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return false
    },
    onchange: null,
  })
}

beforeEach(() => {
  window.localStorage.clear()
  // keep the live section offline-fast: reject any fetch instead of hanging
  globalThis.fetch = () => Promise.reject(new Error('test: offline'))
})

afterEach(() => {
  if (wrapper) {
    wrapper.unmount()
    wrapper = null
  }
  window.matchMedia = origMatchMedia
})

describe('#103 shell — first-open auto switch + persisted manual choice', () => {
  it('no stored pick + small viewport (max-width: 768px matches) → mobile shell', () => {
    stubMatchMedia(true)
    wrapper = mount(App)
    expect(wrapper.find('[data-mobile-app]').exists()).toBe(true)
    expect(wrapper.find('[data-mobile-switch]').exists()).toBe(false)
  })

  it('no stored pick + wide viewport → dark shell', () => {
    stubMatchMedia(false)
    wrapper = mount(App)
    expect(wrapper.find('[data-mobile-app]').exists()).toBe(false)
    expect(wrapper.find('[data-mobile-switch]').exists()).toBe(true)
  })

  it('a stored pick wins over the viewport (desktop stored + small screen)', () => {
    window.localStorage.setItem(KEY, 'desktop')
    stubMatchMedia(true)
    wrapper = mount(App)
    expect(wrapper.find('[data-mobile-app]').exists()).toBe(false)
    expect(wrapper.find('[data-mobile-switch]').exists()).toBe(true)
  })

  it('the manual toggle persists the choice (mobile)', async () => {
    stubMatchMedia(false)
    wrapper = mount(App)
    await wrapper.find('[data-mobile-switch]').trigger('click')
    expect(wrapper.find('[data-mobile-app]').exists()).toBe(true)
    expect(window.localStorage.getItem(KEY)).toBe('mobile')
  })

  it('exiting the mobile shell persists desktop; a later small-screen open still honors it', async () => {
    stubMatchMedia(true)
    wrapper = mount(App)
    expect(wrapper.find('[data-mobile-app]').exists()).toBe(true)
    await wrapper.find('.m-exit').trigger('click')
    expect(window.localStorage.getItem(KEY)).toBe('desktop')
    expect(wrapper.find('[data-mobile-app]').exists()).toBe(false)
    // remount with the small viewport stub still in place: stored desktop wins
    wrapper.unmount()
    wrapper = mount(App)
    expect(wrapper.find('[data-mobile-app]').exists()).toBe(false)
  })
})