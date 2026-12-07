import { describe, expect, it } from 'vitest'
import { dpdBoxTrackingHref, dpdFollowLink, dpdFollowLinkCode } from '@/modules/shop/lib/tracking/dpd-follow-link'

describe('dpdFollowLinkCode', () => {
  it('takes the code out of the link in their email', () => {
    expect(dpdFollowLinkCode('https://www.dpd.co.uk/d/6dPoGvP3DMDN')).toBe('6dPoGvP3DMDN')
  })

  it('takes a code with an underscore or hyphen in it, which DPD does hand out', () => {
    expect(dpdFollowLinkCode('https://www.dpd.co.uk/d/6dPoGZb_sx5M')).toBe('6dPoGZb_sx5M')
    expect(dpdFollowLinkCode('https://www.dpd.co.uk/d/6dPoGZb-sx5M')).toBe('6dPoGZb-sx5M')
  })

  it('forgives the link typed without https:// or www.', () => {
    expect(dpdFollowLinkCode('dpd.co.uk/d/6dPoGvP3DMDN')).toBe('6dPoGvP3DMDN')
    expect(dpdFollowLinkCode('http://dpd.co.uk/d/6dPoGvP3DMDN/')).toBe('6dPoGvP3DMDN')
    expect(dpdFollowLinkCode('  https://www.dpd.co.uk/d/6dPoGvP3DMDN  ')).toBe('6dPoGvP3DMDN')
  })

  it('refuses the long tracking page, which is the easy mistake to make', () => {
    expect(dpdFollowLinkCode('https://track.dpd.co.uk/parcels/15505217097035*21453')).toBeNull()
  })

  it('refuses a bare code, somebody else s link and a lookalike domain', () => {
    expect(dpdFollowLinkCode('6dPoGvP3DMDN')).toBeNull()
    expect(dpdFollowLinkCode('https://multidrop.link/abc123')).toBeNull()
    expect(dpdFollowLinkCode('https://www.notdpd.co.uk/d/6dPoGvP3DMDN')).toBeNull()
    expect(dpdFollowLinkCode('https://www.dpd.co.uk/d/6dPoGvP3DMDN?x=1')).toBeNull()
    expect(dpdFollowLinkCode(null)).toBeNull()
  })
})

describe('dpdFollowLink', () => {
  it('stores every accepted shape as the one link', () => {
    expect(dpdFollowLink('6dPoGvP3DMDN')).toBe('https://www.dpd.co.uk/d/6dPoGvP3DMDN')
  })
})

describe('dpdBoxTrackingHref', () => {
  it('uses the box\'s own follow-my-parcel link when it has one', () => {
    expect(dpdBoxTrackingHref({ code: '15505217517654*21526', shortCode: '6dPowX5cfK7e' }))
      .toBe('https://www.dpd.co.uk/d/6dPowX5cfK7e')
  })
  it('falls back to the public parcel page without one', () => {
    expect(dpdBoxTrackingHref({ code: '15505217517654*21526', shortCode: null }))
      .toBe('https://track.dpd.co.uk/parcels/15505217517654*21526')
  })
  it('makes no link from a key it does not recognise', () => {
    expect(dpdBoxTrackingHref({ code: 'javascript:alert(1)', shortCode: null })).toBeNull()
    expect(dpdBoxTrackingHref({ code: '15505217517654*21526', shortCode: 'bad/code' }))
      .toBe('https://track.dpd.co.uk/parcels/15505217517654*21526')
  })
})
