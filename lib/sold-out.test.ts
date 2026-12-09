import { describe, it, expect } from 'vitest'
import { formatRestockDay, parseCalendarDay, parseLooseCalendarDay, restockSentence, upcomingRestockDate } from '@/modules/shop/lib/sold-out'

const VIEW = { showRestockDate: true, restockText: 'Expected back in stock on {date}', today: '2026-12-09' }

describe('formatRestockDay', () => {
  it('writes the day out, without the year when it is this one', () => {
    expect(formatRestockDay('2026-12-15', '2026-12-09')).toBe('Tuesday the 15th of December')
  })
  it('adds the year when it is not this one', () => {
    expect(formatRestockDay('2027-01-08', '2026-12-09')).toBe('Friday the 8th of January 2027')
  })
  it('gets the awkward ordinals right', () => {
    expect(formatRestockDay('2026-12-11', '2026-12-09')).toBe('Friday the 11th of December')
    expect(formatRestockDay('2026-12-22', '2026-12-09')).toBe('Tuesday the 22nd of December')
    expect(formatRestockDay('2026-12-23', '2026-12-09')).toBe('Wednesday the 23rd of December')
  })
  it('prints nothing for a day that does not exist', () => {
    expect(formatRestockDay('2026-02-31', '2026-12-09')).toBe('')
  })
})

describe('upcomingRestockDate', () => {
  it('keeps today and later', () => {
    expect(upcomingRestockDate('2026-12-09', '2026-12-09')).toBe('2026-12-09')
    expect(upcomingRestockDate('2027-03-01', '2026-12-09')).toBe('2027-03-01')
  })
  it('drops a day that has gone by', () => {
    expect(upcomingRestockDate('2026-12-08', '2026-12-09')).toBeNull()
  })
  it('drops nothing at all', () => {
    expect(upcomingRestockDate(null, '2026-12-09')).toBeNull()
    expect(upcomingRestockDate('', '2026-12-09')).toBeNull()
  })
})

describe('restockSentence', () => {
  it('fills the date into the wording', () => {
    expect(restockSentence(VIEW, '2026-12-15')).toBe('Expected back in stock on Tuesday the 15th of December')
  })
  it('appends the date when the wording forgot the placeholder', () => {
    expect(restockSentence({ ...VIEW, restockText: 'Due back' }, '2026-12-15')).toBe('Due back Tuesday the 15th of December')
  })
  it('says nothing when switched off, past or unset', () => {
    expect(restockSentence({ ...VIEW, showRestockDate: false }, '2026-12-15')).toBe('')
    expect(restockSentence(VIEW, '2026-12-01')).toBe('')
    expect(restockSentence(VIEW, null)).toBe('')
  })
})

describe('parseLooseCalendarDay', () => {
  it('reads ISO and day-first British dates', () => {
    expect(parseLooseCalendarDay('2026-08-13')).toBe('2026-08-13')
    expect(parseLooseCalendarDay('13/08/2026')).toBe('2026-08-13')
    expect(parseLooseCalendarDay('3/4/26')).toBe('2026-04-03')
    expect(parseLooseCalendarDay('13.08.2026')).toBe('2026-08-13')
    expect(parseLooseCalendarDay('13/08/2026 00:00:00')).toBe('2026-08-13')
  })
  it('is null for an empty cell and undefined for nonsense', () => {
    expect(parseLooseCalendarDay('  ')).toBeNull()
    expect(parseLooseCalendarDay('soon')).toBeUndefined()
    expect(parseLooseCalendarDay('31/02/2026')).toBeUndefined()
  })
  it('agrees with the strict parser on what a real day is', () => {
    expect(parseCalendarDay('2026-13-01')).toBeNull()
  })
})
