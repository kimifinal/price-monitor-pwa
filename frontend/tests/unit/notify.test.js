// notify.test.js — #94 通知中心 v1: lib/notify.js 的事件推導 + 已讀持久化。
//
// 兩塊契約：
//   1. deriveNotifications — pure：hit/drop/low 三類型、無 history record 不產
//      事件（誠實邊界）、min_drop_pct 自訂覆蓋（entry 優先於 opts 優先於預設
//      10）、id 隨價格變動（價格變動＝新事件＝重報）、dateText 取 series 最後
//      一筆的 observed_at。recordBySku 被 mock 成可控的 Map，測試完全決定性。
//   2. 已讀持久化 — 'pm.notify.read.v1' 的 JSON array：getReadSet / markRead /
//      markAllRead，以及 storage 壞掉（擲錯／壞 JSON）不炸（gate 19 風格）。
//      localStorage 沿用 tests/setup.js 的 MemoryStorage mock（同
//      watchlist-store.test.js 的写法）。
import { describe, it, expect, beforeEach, vi } from 'vitest'

// Mock the history lookup so each test owns its records — deriveNotifications
// stays the pure unit under test (no dependence on the baked snapshot).
const RECORDS = new Map()
vi.mock('../../src/lib/history.js', () => ({
  recordBySku: (sku) => (sku == null ? null : RECORDS.get(String(sku)) ?? null),
}))

import {
  deriveNotifications,
  getReadSet,
  markRead,
  markAllRead,
  NOTIFY_READ_KEY,
  DEFAULT_MIN_DROP_PCT,
} from '../../src/lib/notify.js'

// One record that satisfies ALL THREE rules: current 900 <= target 1000 (hit),
// drop 15% >= 10 (drop), at_all_time_low (low). The series carries observed_at
// dates so dateText has something honest to read.
function fullRecord(current = 900) {
  return {
    sku: '139339',
    name: 'PQI 35W 雙孔氮化鎵 PD',
    current,
    low: 850,
    drop_pct_from_high: 15,
    at_all_time_low: true,
    last_seen: '2026-11-20T00:00:00',
    series: [
      { observed_at: '2026-11-01T00:00:00', price: 1200 },
      { observed_at: '2026-11-25T00:00:00', price: current },
    ],
  }
}

const ENTRY = { sku: '139339', name: 'PQI 充電器', threshold: { target: 1000 } }

beforeEach(() => {
  RECORDS.clear()
  globalThis.localStorage.clear()
})

describe('notify — deriveNotifications (pure event derivation)', () => {
  it('derives all three event types (hit / drop / low) from one record', () => {
    RECORDS.set('139339', fullRecord())
    const events = deriveNotifications([ENTRY])
    expect(events.map((e) => e.type)).toEqual(['hit', 'drop', 'low'])
    // every event carries the shared shape
    for (const ev of events) {
      expect(ev.sku).toBe('139339')
      expect(ev.name).toBe('PQI 充電器')
      expect(typeof ev.amountText).toBe('string')
      expect(ev.amountText.length).toBeGreaterThan(0)
      expect(ev.dateText).toBe('2026-11-25') // newest series point's observed_at
    }
    // amounts: hit → the target reached; drop → the % off high; low → the low price
    expect(events[0].amountText).toContain('1,000')
    expect(events[1].amountText).toContain('15%')
    expect(events[2].amountText).toContain('850')
  })

  it('emits NOTHING for a sku with no history record (honest boundary)', () => {
    // '139339' is watched but has no record — no events, never an invention.
    const events = deriveNotifications([ENTRY])
    expect(events).toEqual([])
  })

  it('is null-safe on junk input (gate 19): null / non-array / junk entries', () => {
    expect(deriveNotifications(null)).toEqual([])
    expect(deriveNotifications(undefined)).toEqual([])
    expect(deriveNotifications([null, {}, { sku: null }, 'junk'])).toEqual([])
    RECORDS.set('139339', fullRecord())
    // a junk entry alongside a good one: the good one still derives
    const events = deriveNotifications([null, ENTRY])
    expect(events).toHaveLength(3)
  })

  it('respects the min_drop_pct override: entry > opts > default 10', () => {
    // drop 15% — below an entry-level 20 floor, above a 12 floor
    RECORDS.set('139339', fullRecord())
    const entryFloor = { sku: '139339', threshold: { target: 1000, min_drop_pct: 20 } }
    expect(deriveNotifications([entryFloor]).some((e) => e.type === 'drop')).toBe(false)
    const optsFloor = deriveNotifications([ENTRY], { minDropPct: 12 })
    expect(optsFloor.some((e) => e.type === 'drop')).toBe(true)
    // entry floor WINS over the opts floor (entry-level 20 > opts 5)
    const entryWins = deriveNotifications([entryFloor], { minDropPct: 5 })
    expect(entryWins.some((e) => e.type === 'drop')).toBe(false)
    // default floor is 10 — 15% passes, and the exported constant says so
    expect(DEFAULT_MIN_DROP_PCT).toBe(10)
    const lowFloor = { sku: '139339', threshold: { target: 1000 } }
    RECORDS.set('139339', { ...fullRecord(), drop_pct_from_high: 9.9 })
    expect(deriveNotifications([lowFloor]).some((e) => e.type === 'drop')).toBe(false)
  })

  it('hit fires only when isHit passes (current <= target)', () => {
    RECORDS.set('139339', fullRecord(1200)) // current 1200 > target 1000
    const events = deriveNotifications([ENTRY])
    expect(events.some((e) => e.type === 'hit')).toBe(false)
    // no target at all → no hit event (honest), but drop/low still fire
    const noTarget = deriveNotifications([{ sku: '139339', name: 'X' }])
    expect(noTarget.some((e) => e.type === 'hit')).toBe(false)
  })

  it('the event id changes with the price (price move = new event = re-report)', () => {
    RECORDS.set('139339', fullRecord(900))
    const before = deriveNotifications([ENTRY]).find((e) => e.type === 'low')
    expect(before.id).toBe('139339:low:900')
    // price moves → the same rule re-reports under a NEW id
    RECORDS.set('139339', fullRecord(850))
    const after = deriveNotifications([ENTRY]).find((e) => e.type === 'low')
    expect(after.id).toBe('139339:low:850')
    expect(after.id).not.toBe(before.id)
  })

  it('dateText falls back to last_seen, then to "" (UI hides the meta line)', () => {
    RECORDS.set('139339', { ...fullRecord(), series: [] })
    const withSeen = deriveNotifications([ENTRY])[0]
    expect(withSeen.dateText).toBe('2026-11-20')
    RECORDS.set('139339', {
      sku: '139339',
      name: 'X',
      current: 900,
      low: 850,
      drop_pct_from_high: 15,
      at_all_time_low: true,
    })
    const bare = deriveNotifications([ENTRY])[0]
    expect(bare.dateText).toBe('')
  })
})

describe('notify — read-set persistence (pm.notify.read.v1)', () => {
  it('markRead persists the id under the versioned key; getReadSet reads it back', () => {
    expect(NOTIFY_READ_KEY).toBe('pm.notify.read.v1')
    expect(getReadSet().size).toBe(0)
    expect(markRead('139339:low:900')).toBe(true)
    // persisted as a JSON array of ids under the exact key
    expect(JSON.parse(globalThis.localStorage.getItem(NOTIFY_READ_KEY))).toEqual([
      '139339:low:900',
    ])
    const set = getReadSet()
    expect(set.has('139339:low:900')).toBe(true)
    // idempotent — marking again does not duplicate
    markRead('139339:low:900')
    expect(getReadSet().size).toBe(1)
  })

  it('markAllRead merges every id in ONE write (the 全部標為已讀 action)', () => {
    markRead('a:hit:1')
    expect(markAllRead(['b:drop:2', 'c:low:3', 'a:hit:1'])).toBe(true)
    const stored = JSON.parse(globalThis.localStorage.getItem(NOTIFY_READ_KEY))
    expect(stored).toHaveLength(3) // merged, deduped
    expect(getReadSet().size).toBe(3)
    // nothing to do → true, no write needed
    expect(markAllRead([])).toBe(true)
  })

  it('markRead(null) is a no-op that reports no write', () => {
    expect(markRead(null)).toBe(false)
    expect(globalThis.localStorage.getItem(NOTIFY_READ_KEY)).toBe(null)
  })

  it('broken storage NEVER crashes: throwing storage degrades to empty read set', () => {
    // getItem throws (blocked storage / Safari private mode)
    const original = globalThis.localStorage
    globalThis.localStorage = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('quota')
      },
    }
    try {
      expect(getReadSet().size).toBe(0) // honest: everything unread
      expect(markRead('x:hit:1')).toBe(false) // write failed, no throw
      expect(markAllRead(['y:low:2'])).toBe(false) // no throw either
    } finally {
      globalThis.localStorage = original
    }
  })

  it('corrupt JSON in storage reads as an empty set (never a crash)', () => {
    globalThis.localStorage.setItem(NOTIFY_READ_KEY, '{not json')
    expect(getReadSet().size).toBe(0)
    // a valid write after corruption recovers cleanly
    expect(markRead('z:drop:3')).toBe(true)
    expect(JSON.parse(globalThis.localStorage.getItem(NOTIFY_READ_KEY))).toEqual(['z:drop:3'])
    // non-array / non-string junk inside the array is filtered out
    globalThis.localStorage.setItem(NOTIFY_READ_KEY, JSON.stringify([null, 42, 'ok:id']))
    expect([...getReadSet()]).toEqual(['ok:id'])
  })
})