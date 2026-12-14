import { describe, expect, it } from 'vitest'
import {
  interactivePayloadPreviewText,
  validateInteractivePayload,
} from './interactive'
import { parseMessageContent, resolveContentType } from './webhook/parse-content'

describe('interactive catalog & commerce payload validation', () => {
  it('accepts valid catalog payloads and rejects missing body', () => {
    expect(
      validateInteractivePayload({
        kind: 'catalog',
        body: 'Check out our seasonal lineup!',
        footer: 'Tap View catalog below',
        thumbnail_product_retailer_id: 'SKU-101',
      }),
    ).toEqual({ ok: true })

    expect(
      validateInteractivePayload({ kind: 'catalog', body: '  ' }).ok,
    ).toBe(false)
  })

  it('accepts single product messages even without optional body and generates preview', () => {
    const payload = {
      kind: 'product' as const,
      catalog_id: 'cat_900',
      product_retailer_id: 'SKU-202',
      product_name: 'Espresso Machine',
    }
    expect(validateInteractivePayload(payload)).toEqual({ ok: true })
    expect(interactivePayloadPreviewText(payload)).toBe('Espresso Machine')
  })

  it('validates product_list sections and enforces 30-product cap', () => {
    expect(
      validateInteractivePayload({
        kind: 'product_list',
        catalog_id: 'cat_900',
        header: 'Best Sellers',
        body: 'Pick your favorites',
        sections: [
          { title: 'Drinks', product_retailer_ids: ['SKU-1', 'SKU-2'] },
        ],
      }),
    ).toEqual({ ok: true })

    expect(
      validateInteractivePayload({
        kind: 'product_list',
        catalog_id: 'cat_900',
        header: '',
        body: 'Missing header',
        sections: [{ title: 'Drinks', product_retailer_ids: ['SKU-1'] }],
      }).ok,
    ).toBe(false)

    const tooManySkus = Array.from({ length: 31 }, (_, i) => `SKU-${i}`)
    expect(
      validateInteractivePayload({
        kind: 'product_list',
        catalog_id: 'cat_900',
        header: 'All Items',
        body: 'Too many items',
        sections: [{ title: 'Catalog', product_retailer_ids: tooManySkus }],
      }).ok,
    ).toBe(false)
  })

  it('rejects inbound-only order payloads on outbound validation', () => {
    const check = validateInteractivePayload({
      kind: 'order',
      items: [],
      total_amount: 0,
      currency: 'USD',
    })
    expect(check.ok).toBe(false)
  })

  it('parses inbound WhatsApp order webhooks into interactive order payloads', async () => {
    expect(resolveContentType('order')).toBe('interactive')

    const parsed = await parseMessageContent(
      {
        id: 'wamid.ORDER1',
        from: '15551234567',
        timestamp: '1700000000',
        type: 'order',
        order: {
          catalog_id: 'cat_900',
          text: 'Please deliver before 5pm',
          product_items: [
            {
              product_retailer_id: 'SKU-1',
              quantity: 2,
              item_price: 15.5,
              currency: 'USD',
            },
            {
              product_retailer_id: 'SKU-2',
              quantity: 1,
              item_price: 9,
              currency: 'USD',
            },
          ],
        },
      },
      'tok',
      null,
    )

    expect(parsed.interactivePayload).toMatchObject({
      kind: 'order',
      catalog_id: 'cat_900',
      text: 'Please deliver before 5pm',
      total_amount: 40,
      currency: 'USD',
    })
    expect(parsed.contentText).toContain('3 items')
    expect(parsed.contentText).toContain('40.00 USD')
    expect(parsed.contentText).toContain('SKU-1 ×2')
  })
})
