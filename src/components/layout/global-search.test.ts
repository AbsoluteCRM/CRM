import { describe, expect, it } from 'vitest'

import { searchResults } from './global-search'

const clients = [
  {
    id: 'c1',
    display_name: 'Pat Prospect',
    phone: null,
    email: 'pat@example.com',
    billing_address_line1: '12 Elm St',
  },
  {
    id: 'c2',
    display_name: 'Greenfield HOA',
    phone: '403-555-0100',
    email: null,
    billing_address_line1: null,
  },
]
const requests = [
  {
    id: 'r1',
    contact_name: 'Ava Green',
    address: '9 Pine Ave',
    services: [{ name: 'Snow removal' }],
  },
]

describe('searchResults', () => {
  it('needs two characters', () => {
    expect(searchResults('p', clients, requests)).toEqual([])
  })

  it('finds real clients by name or address and requests by name or service', () => {
    expect(searchResults('elm', clients, requests)).toEqual([
      { kind: 'client', id: 'c1', title: 'Pat Prospect', sub: '12 Elm St' },
    ])
    expect(searchResults('green', clients, requests).map((r) => r.id)).toEqual([
      'c2',
      'r1',
    ])
    expect(searchResults('snow', clients, requests)).toEqual([
      {
        kind: 'request',
        id: 'r1',
        title: 'Ava Green',
        sub: 'Snow removal',
      },
    ])
  })

  it('searches only what it is given (workers pass no lists)', () => {
    expect(searchResults('green', [], [])).toEqual([])
  })
})
