import { describe, expect, it } from 'vitest'

import { FIELD_LIMITS } from '#/lib/bulk-routes/limits'
import { duplicateKey, normalizeAddress } from './address-key'

const stop = {
  address_line1: '12 Elm St.',
  address_line2: null,
  city: 'Calgary',
  region: 'AB',
  postal_code: 'T2X 1A1',
}

describe('duplicateKey', () => {
  it('is the normalized address when there is no unit', () => {
    expect(duplicateKey(stop, 'CA')).toBe(
      `${normalizeAddress({
        line1: '12 Elm St.',
        city: 'Calgary',
        region: 'AB',
        postalCode: 'T2X 1A1',
        country: 'CA',
      })}|`,
    )
    expect(duplicateKey(stop, 'CA')).toBe('12 elm st|calgary|ab|t2x1a1|ca|')
  })

  it('ignores case, spacing and punctuation', () => {
    expect(
      duplicateKey(
        { ...stop, address_line1: ' 12  ELM st', postal_code: 't2x1a1' },
        'CA',
      ),
    ).toBe(duplicateKey(stop, 'CA'))
  })

  it('tells units apart', () => {
    const one = duplicateKey({ ...stop, address_line2: '1' }, 'CA')
    expect(one).not.toBe(duplicateKey(stop, 'CA'))
    expect(one).not.toBe(duplicateKey({ ...stop, address_line2: '2' }, 'CA'))
    expect(one).toBe(duplicateKey({ ...stop, address_line2: '#1' }, 'CA'))
  })

  it('works without a city', () => {
    expect(duplicateKey({ ...stop, city: null }, 'CA')).toBe(
      '12 elm st||ab|t2x1a1|ca|',
    )
  })

  it('fits its column at the field limits', () => {
    // Lowercasing this letter gives two code points.
    const longest = (n: number) => 'İ'.repeat(n)
    const key = duplicateKey(
      {
        address_line1: longest(FIELD_LIMITS.address),
        address_line2: longest(FIELD_LIMITS.unit),
        city: longest(FIELD_LIMITS.city),
        region: longest(FIELD_LIMITS.region),
        postal_code: longest(FIELD_LIMITS.postal_code),
      },
      'CA',
    )
    expect([...key]).toHaveLength(967)
  })
})
