// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'

// Two tabs open on the shop used to set each other off: a basket save in one
// wrote its sync stamp to localStorage, the other tab took that write for a
// basket change, re-validated, re-asked the payment note and saved the same
// basket again, which wrote another stamp, and so on - twice a second, per tab,
// until the rate limit refused a save. These pin the two things that stop it:
// only a write to the basket itself counts as a basket change, and a basket the
// server already holds is never saved again.

const CART_KEY = 'cactus_shop_cart'
const basket = [{ productId: 'p1', quantity: 2 }]

type Call = { method: string; url: string }
let calls: Call[] = []
let stamp = 0

function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input)
  const method = init?.method ?? 'GET'
  calls.push({ method, url })
  if (url.endsWith('/cart/store') && method === 'GET') {
    return Promise.resolve(new Response(JSON.stringify({ lines: basket, updatedAt: 'stamp-0' }), { status: 200 }))
  }
  if (url.endsWith('/cart/store') && method === 'PUT') {
    stamp++
    return Promise.resolve(new Response(JSON.stringify({ updatedAt: `stamp-${stamp}` }), { status: 200 }))
  }
  return Promise.resolve(new Response(null, { status: 404 }))
}

// An in-memory store of our own: Node's experimental global localStorage
// shadows jsdom's in this runner and is not usable without a backing file.
function memoryStorage(): Storage {
  const m = new Map<string, string>()
  return {
    get length() { return m.size },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => { m.delete(k) },
    setItem: (k, v) => { m.set(k, String(v)) },
  }
}

const puts = () => calls.filter((c) => c.method === 'PUT').length
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }

// Each test loads the cart afresh (resetModules), and the sync layer hangs
// listeners on window that it never takes down - it lives as long as the page.
// Left alone, every earlier test's copy would keep saving alongside this one's.
let added: [string, EventListenerOrEventListenerObject][] = []
const realAdd = window.addEventListener.bind(window)

beforeEach(() => {
  vi.resetModules()
  added = []
  window.addEventListener = ((type: string, fn: EventListenerOrEventListenerObject, opts?: boolean | AddEventListenerOptions) => {
    added.push([type, fn])
    realAdd(type, fn, opts)
  }) as typeof window.addEventListener
  vi.useFakeTimers()
  calls = []
  stamp = 0
  const store = memoryStorage()
  vi.stubGlobal('localStorage', store)
  Object.defineProperty(window, 'localStorage', { value: store, configurable: true })
  // A returning guest whose basket is level with the server's copy.
  store.setItem(CART_KEY, JSON.stringify(basket))
  store.setItem('cactus_shop_cart_owner', 'guest')
  store.setItem('cactus_shop_cart_synced', 'stamp-0')
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
})

afterEach(() => {
  for (const [type, fn] of added) window.removeEventListener(type, fn)
  window.addEventListener = realAdd
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function load() {
  const cart = await import('@/modules/shop/components/public/cart')
  const seen = vi.fn()
  cart.subscribeCart(seen)
  await flush()
  return { cart, seen }
}

function otherTabWrites(key: string | null) {
  window.dispatchEvent(new StorageEvent('storage', { key }))
}

describe('storage events from other tabs', () => {
  it('ignores writes to keys other than the basket', async () => {
    const { seen } = await load()
    otherTabWrites('cactus_shop_cart_synced')
    otherTabWrites('cactus_shop_placed_order')
    expect(seen).not.toHaveBeenCalled()
  })

  it('reacts to a write to the basket, and to a cleared store', async () => {
    const { seen } = await load()
    otherTabWrites(CART_KEY)
    otherTabWrites(null)
    expect(seen).toHaveBeenCalledTimes(2)
  })
})

describe('saving the basket', () => {
  it('never saves a basket the server already holds', async () => {
    await load()
    // Another tab saved the very same basket: the event arrives, nothing changed.
    otherTabWrites(CART_KEY)
    window.dispatchEvent(new CustomEvent('cactus-shop-cart-changed'))
    await vi.advanceTimersByTimeAsync(2000)
    expect(puts()).toBe(0)
  })

  it('still saves a real change, once, and not again for its echo', async () => {
    const { cart } = await load()
    cart.setLineQuantity('p1', 3)
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    expect(puts()).toBe(1)
    // The echo of that save arriving back from another tab.
    otherTabWrites(CART_KEY)
    otherTabWrites('cactus_shop_cart_synced')
    await vi.advanceTimersByTimeAsync(2000)
    expect(puts()).toBe(1)
  })

  it('saves a change made while an earlier save is still on its way', async () => {
    const { cart } = await load()
    cart.setLineQuantity('p1', 3)
    await vi.advanceTimersByTimeAsync(700)
    // Put back before that save has answered: the server is about to hold 3, so
    // going back to 2 must still be sent rather than skipped as "already synced".
    cart.setLineQuantity('p1', 2)
    await vi.advanceTimersByTimeAsync(1000)
    await flush()
    expect(puts()).toBe(2)
  })
})

describe('matchesLastSync', () => {
  it('is false before any sync, and true only for the identical basket', async () => {
    const { matchesLastSync } = await import('@/modules/shop/components/public/cart-sync')
    expect(matchesLastSync(basket, '')).toBe(false)
    expect(matchesLastSync(basket, JSON.stringify(basket))).toBe(true)
    expect(matchesLastSync([{ productId: 'p1', quantity: 3 }], JSON.stringify(basket))).toBe(false)
  })
})
