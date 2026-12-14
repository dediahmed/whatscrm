import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, RATE_LIMITS, rateLimitResponse } from '@/lib/rate-limit'
import { decrypt } from '@/lib/whatsapp/encryption'
import { secretDb } from '@/lib/supabase/secret-client'
import {
  fetchCatalogProducts,
  fetchWabaCatalogs,
  getCommerceSettings,
  updateCommerceSettings,
  type MetaCatalogProduct,
  type MetaCatalogSummary,
  type MetaCommerceSettings,
} from '@/lib/whatsapp/catalog-api'

const CACHE_HEADERS = { 'Cache-Control': 'private, no-store' } as const

/**
 * GET /api/whatsapp/catalog[?catalog_id=...&search=...]
 *
 * Lists Meta Commerce Manager catalogs linked to the account's WABA,
 * reads commerce visibility / cart settings for the phone number, and
 * fetches products for the requested (or first linked) catalog.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount()

    const limit = checkRateLimit(`wa-catalog:${userId}`, RATE_LIMITS.whatsappHealth)
    if (!limit.success) return rateLimitResponse(limit)

    const { data: config, error: cfgErr } = await secretDb(supabase)
      .from('whatsapp_config')
      .select('phone_number_id, waba_id, access_token')
      .eq('account_id', accountId)
      .maybeSingle()

    if (cfgErr || !config || !config.access_token) {
      return NextResponse.json(
        {
          configured: false,
          catalogs: [],
          active_catalog_id: null,
          commerce_settings: null,
          products: [],
          catalog_error: null,
        },
        { headers: CACHE_HEADERS },
      )
    }

    const accessToken = decrypt(config.access_token)
    const url = new URL(request.url)
    const requestedCatalogId = url.searchParams.get('catalog_id')?.trim() || null
    const search = url.searchParams.get('search')?.trim() || undefined

    let catalogs: MetaCatalogSummary[] = []
    let commerceSettings: MetaCommerceSettings | null = null
    let catalogError: string | null = null

    const [catalogRes, settingsRes] = await Promise.allSettled([
      fetchWabaCatalogs({ wabaId: config.waba_id, accessToken }),
      getCommerceSettings({ phoneNumberId: config.phone_number_id, accessToken }),
    ])

    if (catalogRes.status === 'fulfilled') {
      catalogs = catalogRes.value
    } else {
      catalogError =
        catalogRes.reason instanceof Error
          ? catalogRes.reason.message
          : 'Failed to load linked catalogs'
    }

    if (settingsRes.status === 'fulfilled') {
      commerceSettings = settingsRes.value
    }

    const activeCatalogId =
      requestedCatalogId && catalogs.some((c) => c.id === requestedCatalogId)
        ? requestedCatalogId
        : requestedCatalogId ?? catalogs[0]?.id ?? null

    let products: MetaCatalogProduct[] = []
    if (activeCatalogId) {
      try {
        products = await fetchCatalogProducts({
          catalogId: activeCatalogId,
          accessToken,
          limit: 50,
          search,
        })
      } catch (err) {
        if (!catalogError) {
          catalogError =
            err instanceof Error ? err.message : 'Failed to load catalog products'
        }
      }
    }

    return NextResponse.json(
      {
        configured: true,
        catalogs,
        active_catalog_id: activeCatalogId,
        commerce_settings: commerceSettings,
        products,
        catalog_error: catalogError,
      },
      { headers: CACHE_HEADERS },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * PATCH /api/whatsapp/catalog  (admin+)
 *
 * Updates WhatsApp storefront visibility (`is_catalog_visible`) and shopping
 * cart availability (`is_cart_enabled`) on the business phone number.
 */
export async function PATCH(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(
      `wa-catalog-admin:${userId}`,
      RATE_LIMITS.whatsappAdmin,
    )
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as {
      is_catalog_visible?: unknown
      is_cart_enabled?: unknown
    } | null

    const isCatalogVisible =
      typeof body?.is_catalog_visible === 'boolean'
        ? body.is_catalog_visible
        : undefined
    const isCartEnabled =
      typeof body?.is_cart_enabled === 'boolean' ? body.is_cart_enabled : undefined

    if (isCatalogVisible === undefined && isCartEnabled === undefined) {
      return NextResponse.json(
        { error: 'Provide is_catalog_visible or is_cart_enabled' },
        { status: 400 },
      )
    }

    const { data: config, error: cfgErr } = await secretDb(supabase)
      .from('whatsapp_config')
      .select('phone_number_id, access_token')
      .eq('account_id', accountId)
      .maybeSingle()

    if (cfgErr || !config || !config.access_token) {
      return NextResponse.json(
        { error: 'WhatsApp integration is not configured yet.' },
        { status: 400 },
      )
    }

    const accessToken = decrypt(config.access_token)
    await updateCommerceSettings({
      phoneNumberId: config.phone_number_id,
      accessToken,
      isCatalogVisible,
      isCartEnabled,
    })

    const updated = await getCommerceSettings({
      phoneNumberId: config.phone_number_id,
      accessToken,
    })

    return NextResponse.json(
      { commerce_settings: updated },
      { headers: CACHE_HEADERS },
    )
  } catch (err) {
    return toErrorResponse(err)
  }
}
