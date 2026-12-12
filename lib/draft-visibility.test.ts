import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/modules/shop/lib/access', () => ({ canPreviewDraftProducts: vi.fn() }))
vi.mock('@/modules/shop/lib/config', () => ({ getShopConfigCached: vi.fn() }))

import { canPreviewDraftProducts } from '@/modules/shop/lib/access'
import { getShopConfigCached } from '@/modules/shop/lib/config'
import { staffSeesDraftsInCategories } from './draft-visibility'

const withSetting = (on: boolean) =>
  vi.mocked(getShopConfigCached).mockResolvedValue({ draftsInCategoriesForStaff: on } as Awaited<ReturnType<typeof getShopConfigCached>>)

describe('staffSeesDraftsInCategories', () => {
  beforeEach(() => {
    vi.mocked(canPreviewDraftProducts).mockReset()
  })

  it('switched off: no drafts, and no session read at all', async () => {
    withSetting(false)
    expect(await staffSeesDraftsInCategories()).toBe(false)
    expect(canPreviewDraftProducts).not.toHaveBeenCalled()
  })

  it('switched on: staff see drafts, shoppers do not', async () => {
    withSetting(true)
    vi.mocked(canPreviewDraftProducts).mockResolvedValue(true)
    expect(await staffSeesDraftsInCategories()).toBe(true)
    vi.mocked(canPreviewDraftProducts).mockResolvedValue(false)
    expect(await staffSeesDraftsInCategories()).toBe(false)
  })

  it('a session check that throws shows no drafts', async () => {
    withSetting(true)
    vi.mocked(canPreviewDraftProducts).mockRejectedValue(new Error('no request'))
    expect(await staffSeesDraftsInCategories()).toBe(false)
  })
})
