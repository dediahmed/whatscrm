import { META_API_BASE, metaFetchJson } from './meta-api'

export interface MetaCatalogSummary {
  id: string
  name: string
  product_count?: number
}

export interface MetaCatalogProduct {
  id: string
  retailer_id: string
  name: string
  description: string | null
  price: string | null
  currency: string | null
  availability: string | null
  image_url: string | null
  url: string | null
}

export interface MetaCommerceSettings {
  is_catalog_visible: boolean
  is_cart_enabled: boolean
}

/**
 * List Commerce Manager catalogs linked to a WhatsApp Business Account.
 * Requires the WhatsApp / System User token to carry `catalog_management`.
 */
export async function fetchWabaCatalogs(args: {
  wabaId: string
  accessToken: string
}): Promise<MetaCatalogSummary[]> {
  const { wabaId, accessToken } = args
  const fields = encodeURIComponent('id,name,product_count')
  const data = await metaFetchJson<{
    data?: Array<{ id?: unknown; name?: unknown; product_count?: unknown }>
  }>(`${META_API_BASE}/${wabaId}/product_catalogs?fields=${fields}`, accessToken)

  if (!Array.isArray(data.data)) return []
  return data.data
    .filter((row): row is { id: string; name?: unknown; product_count?: unknown } =>
      typeof row.id === 'string' && row.id.trim() !== '',
    )
    .map((row) => ({
      id: row.id.trim(),
      name:
        typeof row.name === 'string' && row.name.trim()
          ? row.name.trim()
          : `Catalog ${row.id.trim()}`,
      product_count:
        typeof row.product_count === 'number' ? row.product_count : undefined,
    }))
}

/**
 * Fetch products from a Meta Commerce Manager catalog, optionally filtering
 * in-memory by search query across `name`, `retailer_id` (SKU), and `description`.
 */
export async function fetchCatalogProducts(args: {
  catalogId: string
  accessToken: string
  limit?: number
  search?: string
}): Promise<MetaCatalogProduct[]> {
  const { catalogId, accessToken, limit = 50, search } = args
  const fields = encodeURIComponent(
    'id,retailer_id,name,description,price,currency,availability,image_url,url',
  )
  const boundedLimit = Math.min(Math.max(limit, 1), 100)
  const data = await metaFetchJson<{
    data?: Array<Record<string, unknown>>
  }>(
    `${META_API_BASE}/${catalogId}/products?fields=${fields}&limit=${boundedLimit}`,
    accessToken,
  )

  if (!Array.isArray(data.data)) return []
  const normalized: MetaCatalogProduct[] = []
  for (const row of data.data) {
    const id = typeof row.id === 'string' ? row.id.trim() : ''
    const retailerId =
      typeof row.retailer_id === 'string' && row.retailer_id.trim()
        ? row.retailer_id.trim()
        : id
    if (!id || !retailerId) continue
    normalized.push({
      id,
      retailer_id: retailerId,
      name:
        typeof row.name === 'string' && row.name.trim()
          ? row.name.trim()
          : retailerId,
      description:
        typeof row.description === 'string' ? row.description : null,
      price: typeof row.price === 'string' ? row.price : null,
      currency: typeof row.currency === 'string' ? row.currency : null,
      availability:
        typeof row.availability === 'string' ? row.availability : null,
      image_url: typeof row.image_url === 'string' ? row.image_url : null,
      url: typeof row.url === 'string' ? row.url : null,
    })
  }

  const q = search?.trim().toLowerCase()
  if (!q) return normalized
  return normalized.filter(
    (p) =>
      p.name.toLowerCase().includes(q) ||
      p.retailer_id.toLowerCase().includes(q) ||
      (p.description?.toLowerCase().includes(q) ?? false),
  )
}

/**
 * Read WhatsApp Commerce Settings (catalog storefront icon & shopping cart)
 * for a given phone number ID.
 */
export async function getCommerceSettings(args: {
  phoneNumberId: string
  accessToken: string
}): Promise<MetaCommerceSettings> {
  const { phoneNumberId, accessToken } = args
  const data = await metaFetchJson<{
    data?: Array<{
      is_catalog_visible?: unknown
      is_cart_enabled?: unknown
    }>
    is_catalog_visible?: unknown
    is_cart_enabled?: unknown
  }>(`${META_API_BASE}/${phoneNumberId}/whatsapp_commerce_settings`, accessToken)

  const entry = Array.isArray(data.data) ? data.data[0] : data
  return {
    is_catalog_visible: Boolean(entry?.is_catalog_visible),
    is_cart_enabled: Boolean(entry?.is_cart_enabled),
  }
}

/**
 * Update WhatsApp Commerce Settings (`is_catalog_visible`, `is_cart_enabled`)
 * on a business phone number.
 */
export async function updateCommerceSettings(args: {
  phoneNumberId: string
  accessToken: string
  isCatalogVisible?: boolean
  isCartEnabled?: boolean
}): Promise<{ success: boolean }> {
  const { phoneNumberId, accessToken, isCatalogVisible, isCartEnabled } = args
  const payload: Record<string, boolean> = {}
  if (typeof isCatalogVisible === 'boolean') {
    payload.is_catalog_visible = isCatalogVisible
  }
  if (typeof isCartEnabled === 'boolean') {
    payload.is_cart_enabled = isCartEnabled
  }

  await metaFetchJson<{ success?: boolean }>(
    `${META_API_BASE}/${phoneNumberId}/whatsapp_commerce_settings`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  )
  return { success: true }
}
