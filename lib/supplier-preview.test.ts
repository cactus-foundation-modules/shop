import { describe, it, expect, vi, beforeEach } from 'vitest'

const jar = new Map<string, string>()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
  }),
}))
vi.mock('@/lib/config/env', () => ({ getSessionSecret: () => 'x'.repeat(40) }))
const stored = { password: null as string | null }
vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    $queryRaw: vi.fn(async () => [{ preview_password: stored.password }]),
    $executeRaw: vi.fn(async () => 1),
  },
}))

import {
  PREVIEW_COOKIE,
  grantSupplierPreview,
  hasSupplierPreviewAccess,
  isSupplierPreviewable,
  parsePreviewCookie,
  previewPasswordMatches,
  serialisePreviewCookie,
  supplierPreviewAvailable,
} from '@/modules/shop/lib/supplier-preview'

const draft = { id: 'p1', status: 'DRAFT' as const, catalogueHidden: false, partsOnly: false }

beforeEach(() => {
  jar.clear()
  stored.password = null
})

describe('isSupplierPreviewable', () => {
  it('opens plain drafts only', () => {
    expect(isSupplierPreviewable(draft)).toBe(true)
    expect(isSupplierPreviewable({ ...draft, status: 'ACTIVE' })).toBe(false)
    expect(isSupplierPreviewable({ ...draft, status: 'ARCHIVED' })).toBe(false)
    expect(isSupplierPreviewable({ ...draft, catalogueHidden: true })).toBe(false)
    expect(isSupplierPreviewable({ ...draft, partsOnly: true })).toBe(false)
  })
})

describe('previewPasswordMatches', () => {
  it('matches exactly, ignoring stray spaces around what was typed', () => {
    expect(previewPasswordMatches('Secret12', 'Secret12')).toBe(true)
    expect(previewPasswordMatches('  Secret12 ', 'Secret12')).toBe(true)
    expect(previewPasswordMatches('secret12', 'Secret12')).toBe(false)
    expect(previewPasswordMatches('Secret1', 'Secret12')).toBe(false)
  })
})

describe('preview cookie', () => {
  it('round-trips and drops junk', () => {
    const grants = parsePreviewCookie('a.mac1,junk,.x,b.,c.mac3')
    expect([...grants]).toEqual([['a', 'mac1'], ['c', 'mac3']])
    expect(serialisePreviewCookie(grants)).toBe('a.mac1,c.mac3')
  })

  it('keeps only the newest twenty', () => {
    const grants = new Map(Array.from({ length: 25 }, (_, i) => [`p${i}`, 'm'] as [string, string]))
    const kept = parsePreviewCookie(serialisePreviewCookie(grants))
    expect(kept.size).toBe(20)
    expect(kept.has('p0')).toBe(false)
    expect(kept.has('p24')).toBe(true)
  })
})

describe('access', () => {
  it('is granted by the right password and lost when it changes', async () => {
    stored.password = 'Secret12'
    expect(await hasSupplierPreviewAccess(draft)).toBe(false)
    await grantSupplierPreview('p1', 'Secret12')
    expect(jar.get(PREVIEW_COOKIE)).toMatch(/^p1\./)
    expect(await hasSupplierPreviewAccess(draft)).toBe(true)

    stored.password = 'Changed99'
    expect(await hasSupplierPreviewAccess(draft)).toBe(false)
    stored.password = null
    expect(await hasSupplierPreviewAccess(draft)).toBe(false)
  })

  it('does not carry one product grant over to another', async () => {
    stored.password = 'Secret12'
    await grantSupplierPreview('p1', 'Secret12')
    expect(await hasSupplierPreviewAccess({ ...draft, id: 'p2' })).toBe(false)
  })

  it('stops working once the product is no longer a draft', async () => {
    stored.password = 'Secret12'
    await grantSupplierPreview('p1', 'Secret12')
    expect(await hasSupplierPreviewAccess({ ...draft, status: 'ARCHIVED' })).toBe(false)
  })

  it('offers the password form only on a draft that has a password', async () => {
    expect(await supplierPreviewAvailable(draft)).toBe(false)
    stored.password = 'Secret12'
    expect(await supplierPreviewAvailable(draft)).toBe(true)
    expect(await supplierPreviewAvailable({ ...draft, status: 'ACTIVE' })).toBe(false)
  })
})
