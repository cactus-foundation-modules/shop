import { describe, expect, it } from 'vitest'
import { REDIRECT_FALLBACK_REFUSAL, redirectFallbackRefusal } from '@/modules/shop/lib/payments/redirect-fallback'

// The gate in front of "pay on the provider's own page instead". Asked before
// any order or draft is written, so a refusal here leaves nothing behind.

describe('redirectFallbackRefusal', () => {
  it('lets an ordinary checkout through, whatever the provider declares', () => {
    expect(redirectFallbackRefusal({}, undefined)).toBeNull()
    expect(redirectFallbackRefusal({}, false)).toBeNull()
    expect(redirectFallbackRefusal({ redirectFallback: true }, undefined)).toBeNull()
    expect(redirectFallbackRefusal({ redirectFallback: false }, false)).toBeNull()
  })

  it('lets a handover through to a provider that declares it honours one', () => {
    expect(redirectFallbackRefusal({ redirectFallback: true }, true)).toBeNull()
  })

  // A provider that has not been taught the flag would take its on-page path
  // regardless, and the shopper would be left with an order and no page to pay
  // for it on.
  it('refuses a handover to a provider that has not declared it', () => {
    expect(redirectFallbackRefusal({}, true)).toBe(REDIRECT_FALLBACK_REFUSAL)
    expect(redirectFallbackRefusal({ redirectFallback: false }, true)).toBe(REDIRECT_FALLBACK_REFUSAL)
  })

  it('words the refusal for a shopper, not a developer', () => {
    expect(REDIRECT_FALLBACK_REFUSAL).toMatch(/choose another way to pay/)
  })
})
