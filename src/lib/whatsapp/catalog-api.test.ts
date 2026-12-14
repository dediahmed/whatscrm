import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fetchCatalogProducts,
  fetchWabaCatalogs,
  getCommerceSettings,
  updateCommerceSettings,
} from './catalog-api'

const origFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = origFetch
  vi.restoreAllMocks()
})

describe('WhatsApp Commerce Manager catalog API helpers', () => {
  it('lists catalogs linked to a WABA', async () => {
    let seenUrl = ''
    globalThis.fetch = (async (url: unknown) => {
      seenUrl = String(url)
      return new Response(
        JSON.stringify({
          data: [
            { id: 'cat_123', name: 'Main Store Feed', product_count: 42 },
            { id: 'cat_456' },
          ],
        }),
        { status: 200 },
      )
    }) as typeof fetch

    const catalogs = await fetchWabaCatalogs({
      wabaId: 'waba_99',
      accessToken: 'tok_abc',
    })

    expect(seenUrl).toContain('/waba_99/product_catalogs')
    expect(catalogs).toEqual([
      { id: 'cat_123', name: 'Main Store Feed', product_count: 42 },
      { id: 'cat_456', name: 'Catalog cat_456', product_count: undefined },
    ])
  })

  it('fetches catalog products and filters case-insensitively by search', async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'p1',
              retailer_id: 'SKU-RED-SHOE',
              name: 'Running Shoe',
              price: '$89.00',
              currency: 'USD',
              availability: 'in stock',
              image_url: 'https://cdn.example.com/shoe.jpg',
            },
            {
              id: 'p2',
              retailer_id: 'SKU-CAP-02',
              name: 'Cotton Cap',
              price: '$25.00',
              currency: 'USD',
              availability: 'in stock',
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch

    const filtered = await fetchCatalogProducts({
      catalogId: 'cat_123',
      accessToken: 'tok_abc',
      search: 'red-shoe',
    })

    expect(filtered).toHaveLength(1)
    expect(filtered[0]).toMatchObject({
      retailer_id: 'SKU-RED-SHOE',
      name: 'Running Shoe',
      price: '$89.00',
    })
  })

  it('reads and updates WhatsApp phone commerce visibility & cart settings', async () => {
    const calls: Array<{ url: string; method?: string; body?: string }> = []
    globalThis.fetch = (async (url: unknown, init?: { method?: string; body?: string }) => {
      calls.push({ url: String(url), method: init?.method, body: init?.body })
      if (init?.method === 'POST') {
        return new Response(JSON.stringify({ success: true }), { status: 200 })
      }
      return new Response(
        JSON.stringify({
          data: [{ is_catalog_visible: true, is_cart_enabled: true }],
        }),
        { status: 200 },
      )
    }) as typeof fetch

    const settings = await getCommerceSettings({
      phoneNumberId: 'phone_1',
      accessToken: 'tok_abc',
    })
    expect(settings).toEqual({
      is_catalog_visible: true,
      is_cart_enabled: true,
    })

    const updated = await updateCommerceSettings({
      phoneNumberId: 'phone_1',
      accessToken: 'tok_abc',
      isCatalogVisible: true,
      isCartEnabled: false,
    })
    expect(updated).toEqual({ success: true })
    expect(JSON.parse(calls[1]!.body ?? '{}')).toEqual({
      is_catalog_visible: true,
      is_cart_enabled: false,
    })
  })
})
