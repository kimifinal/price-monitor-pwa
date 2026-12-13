import { describe, it, expect, beforeEach } from 'vitest'
import {
  isWatched,
  count,
  list,
  addWatch,
  removeWatch,
  toggleWatch,
  restoreWatch,
  updateTarget,
  setNotify,
  seed,
} from '../../src/lib/watchlist-store.js'
import { WATCHLIST_KEY } from '../../src/lib/watchlist.js'

// A couple of deterministic entries. sku types differ on purpose ('1' vs 2)
// to prove the store compares skus as strings, like findEntry.
const A = { sku: '1', name: 'A', threshold: { target: 100 } }
const B = { sku: 2, name: 'B' }

const savedSkus = () =>
  JSON.parse(globalThis.localStorage.getItem(WATCHLIST_KEY)).map((e) => String(e.sku))

beforeEach(() => {
  globalThis.localStorage.clear()
  seed([A, B])
})

describe('watchlist-store — isWatched + count (reactive reads)', () => {
  it('isWatched matches by sku as a string (numeric and string sku alike)', () => {
    expect(isWatched('1')).toBe(true)
    expect(isWatched(2)).toBe(true) // numeric sku matches the string compare
    expect(isWatched(999)).toBe(false)
    expect(isWatched(null)).toBe(false)
  })

  it('count reflects the seeded list', () => {
    expect(count.value).toBe(2)
  })

  it('list() returns the current reactive list', () => {
    expect(list()).toHaveLength(2)
  })
})

describe('watchlist-store — mutations persist offline', () => {
  it('addWatch appends + persists, and dedups by sku', () => {
    expect(addWatch({ sku: 3, name: 'C' })).toBe(true)
    expect(count.value).toBe(3)
    expect(isWatched(3)).toBe(true)
    // dedup: the same sku again is a no-op
    expect(addWatch({ sku: 3, name: 'C2' })).toBe(false)
    expect(count.value).toBe(3)
    expect(savedSkus()).toEqual(['1', '2', '3']) // persisted through saveWatchlist
  })

  it('removeWatch removes + returns the entry + persists the shrunk list', () => {
    const removed = removeWatch(2)
    expect(removed).toMatchObject({ sku: 2, name: 'B' })
    expect(count.value).toBe(1)
    expect(isWatched(2)).toBe(false)
    expect(savedSkus()).toEqual(['1'])
  })

  it('removeWatch of an absent sku returns null and changes nothing', () => {
    expect(removeWatch(999)).toBeNull()
    expect(count.value).toBe(2)
  })

  it('toggleWatch adds when absent, removes when present', () => {
    expect(toggleWatch({ sku: 5, name: 'E' })).toBe(true) // now watched
    expect(isWatched(5)).toBe(true)
    expect(toggleWatch({ sku: 5, name: 'E' })).toBe(false) // now unwatched
    expect(isWatched(5)).toBe(false)
    expect(count.value).toBe(2)
  })

  it('restoreWatch re-adds a removed entry (the Snackbar 恢復 path)', () => {
    const removed = removeWatch(1)
    expect(count.value).toBe(1)
    expect(restoreWatch(removed)).toBe(true)
    expect(count.value).toBe(2)
    expect(isWatched('1')).toBe(true)
  })

  it('addWatch refuses junk (no sku)', () => {
    expect(addWatch(null)).toBe(false)
    expect(addWatch({ name: 'no sku' })).toBe(false)
    expect(count.value).toBe(2)
  })

  it('updateTarget sets the target and persists, keeping other fields', () => {
    expect(updateTarget(2, 88)).toBe(true)
    const entry = list().find((e) => String(e.sku) === '2')
    expect(entry.threshold.target).toBe(88)
    expect(entry.name).toBe('B') // other fields kept verbatim
    // persisted
    const saved = JSON.parse(globalThis.localStorage.getItem(WATCHLIST_KEY))
    expect(saved.find((e) => String(e.sku) === '2').threshold.target).toBe(88)
  })

  it('updateTarget of an absent sku returns null/false and changes nothing', () => {
    expect(updateTarget(999, 5)).toBe(false)
    expect(count.value).toBe(2)
  })
})

describe('watchlist-store — seed (test seam)', () => {
  it('seed overwrites the store wholesale', () => {
    seed([])
    expect(count.value).toBe(0)
    expect(list()).toEqual([])
    seed([A])
    expect(count.value).toBe(1)
  })

  it('seed deep-clones so the source list is never mutated', () => {
    const src = [{ sku: 9, name: 'Z' }]
    seed(src)
    src[0].name = 'MUTATED'
    expect(list()[0].name).toBe('Z') // the store kept its own clone
  })
})

describe('watchlist-store — setNotify (#92)', () => {
  it('persists the notify flag and keeps other fields verbatim', () => {
    expect(setNotify('1', true)).toBe(true)
    const e = list().find((x) => String(x.sku) === '1')
    expect(e.notify).toBe(true)
    expect(e.threshold).toEqual({ target: 100 }) // untouched
    expect(JSON.parse(localStorage.getItem(WATCHLIST_KEY))[0].notify).toBe(true)
  })

  it('turns notify off and no-ops for unknown/missing sku', () => {
    setNotify(2, true)
    setNotify(2, false)
    expect(list().find((x) => String(x.sku) === '2').notify).toBe(false)
    expect(setNotify(null, true)).toBe(false)
    expect(setNotify(777, true)).toBe(false)
  })
})