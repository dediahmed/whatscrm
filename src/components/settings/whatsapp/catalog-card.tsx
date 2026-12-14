'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  Loader2,
  Package,
  RefreshCw,
  Search,
  ShoppingCart,
  Store,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import type {
  MetaCatalogProduct,
  MetaCatalogSummary,
  MetaCommerceSettings,
} from '@/lib/whatsapp/catalog-api'

interface WhatsAppCatalogCardProps {
  configured: boolean
  canEditSettings: boolean
}

export function WhatsAppCatalogCard({
  configured,
  canEditSettings,
}: WhatsAppCatalogCardProps) {
  const [loading, setLoading] = useState(false)
  const [savingToggle, setSavingToggle] = useState(false)
  const [catalogs, setCatalogs] = useState<MetaCatalogSummary[]>([])
  const [activeCatalogId, setActiveCatalogId] = useState<string | null>(null)
  const [commerceSettings, setCommerceSettings] =
    useState<MetaCommerceSettings | null>(null)
  const [products, setProducts] = useState<MetaCatalogProduct[]>([])
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [search, setSearch] = useState('')

  const fetchCatalog = async (opts?: { catalogId?: string; query?: string }) => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (opts?.catalogId) params.set('catalog_id', opts.catalogId)
      if (opts?.query?.trim()) params.set('search', opts.query.trim())
      const qs = params.toString()
      const res = await fetch(`/api/whatsapp/catalog${qs ? `?${qs}` : ''}`)
      const data = (await res.json().catch(() => null)) as {
        configured?: boolean
        catalogs?: MetaCatalogSummary[]
        active_catalog_id?: string | null
        commerce_settings?: MetaCommerceSettings | null
        products?: MetaCatalogProduct[]
        catalog_error?: string | null
        error?: string
      } | null
      if (!res.ok) {
        toast.error(data?.error ?? 'Failed to load catalog')
        return
      }
      if (data) {
        setCatalogs(Array.isArray(data.catalogs) ? data.catalogs : [])
        setActiveCatalogId(data.active_catalog_id ?? null)
        setCommerceSettings(data.commerce_settings ?? null)
        setProducts(Array.isArray(data.products) ? data.products : [])
        setCatalogError(data.catalog_error ?? null)
      }
    } catch {
      toast.error('Failed to load WhatsApp catalog')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!configured) return
    let active = true
    ;(async () => {
      try {
        const res = await fetch('/api/whatsapp/catalog')
        const data = (await res.json().catch(() => null)) as {
          catalogs?: MetaCatalogSummary[]
          active_catalog_id?: string | null
          commerce_settings?: MetaCommerceSettings | null
          products?: MetaCatalogProduct[]
          catalog_error?: string | null
        } | null
        if (!active || !res.ok || !data) return
        setCatalogs(Array.isArray(data.catalogs) ? data.catalogs : [])
        setActiveCatalogId(data.active_catalog_id ?? null)
        setCommerceSettings(data.commerce_settings ?? null)
        setProducts(Array.isArray(data.products) ? data.products : [])
        setCatalogError(data.catalog_error ?? null)
      } catch {
        // Handled explicitly when the user clicks Refresh
      }
    })()
    return () => {
      active = false
    }
  }, [configured])

  if (!configured) return null

  const updateSetting = async (
    patch: Partial<{ is_catalog_visible: boolean; is_cart_enabled: boolean }>,
  ) => {
    if (!canEditSettings || savingToggle) return
    setSavingToggle(true)
    try {
      const res = await fetch('/api/whatsapp/catalog', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const data = (await res.json().catch(() => null)) as {
        commerce_settings?: MetaCommerceSettings
        error?: string
      } | null
      if (!res.ok) {
        toast.error(data?.error ?? 'Could not update WhatsApp commerce setting')
        return
      }
      if (data?.commerce_settings) {
        setCommerceSettings(data.commerce_settings)
      }
      toast.success('WhatsApp Commerce settings updated')
    } catch {
      toast.error('Could not update WhatsApp commerce setting')
    } finally {
      setSavingToggle(false)
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Store className="h-4 w-4 text-primary" />
            Commerce Manager Catalog
          </CardTitle>
          <CardDescription>
            Sync your Meta Commerce Manager product feed, manage cart visibility, and inspect product SKUs used in Automations and Inbox.
          </CardDescription>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            void fetchCatalog({
              catalogId: activeCatalogId ?? undefined,
              query: search,
            })
          }
          disabled={loading}
          className="h-9"
        >
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Sync from Meta
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        {commerceSettings && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 p-3">
              <div className="min-w-0">
                <Label htmlFor="catalog-visible-switch" className="text-sm font-medium">
                  Storefront icon visible
                </Label>
                <p className="text-xs text-muted-foreground">
                  Show catalog button in WhatsApp chat headers
                </p>
              </div>
              <Switch
                id="catalog-visible-switch"
                checked={commerceSettings.is_catalog_visible}
                disabled={!canEditSettings || savingToggle}
                onCheckedChange={(checked) =>
                  void updateSetting({ is_catalog_visible: checked })
                }
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 p-3">
              <div className="min-w-0">
                <Label htmlFor="catalog-cart-switch" className="text-sm font-medium">
                  Shopping cart enabled
                </Label>
                <p className="text-xs text-muted-foreground">
                  Allow customers to send cart orders in chat
                </p>
              </div>
              <Switch
                id="catalog-cart-switch"
                checked={commerceSettings.is_cart_enabled}
                disabled={!canEditSettings || savingToggle}
                onCheckedChange={(checked) =>
                  void updateSetting({ is_cart_enabled: checked })
                }
              />
            </div>
          </div>
        )}

        {catalogError && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-300">
            Could not read catalog from Meta ({catalogError}). Make sure your Commerce Manager catalog is connected in WhatsApp Manager and your token has{' '}
            <code className="font-mono">catalog_management</code> permission.
          </div>
        )}

        {catalogs.length === 0 && !catalogError ? (
          <div className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">
            No Commerce Manager catalog is linked to this WABA yet. Connect your feed in{' '}
            <span className="font-medium text-foreground">
              Meta Business Suite → WhatsApp Manager → Catalog
            </span>{' '}
            and click <span className="font-medium text-foreground">Sync from Meta</span>.
          </div>
        ) : null}

        {catalogs.length > 0 && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {catalogs.map((cat) => {
                  const selected = cat.id === activeCatalogId
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() =>
                        void fetchCatalog({ catalogId: cat.id, query: search })
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                        selected
                          ? 'border-primary bg-primary/10 text-foreground'
                          : 'border-border bg-muted/40 text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <Package className="h-3.5 w-3.5 text-primary" />
                      <span>{cat.name}</span>
                      <span className="font-mono text-muted-foreground">
                        #{cat.id}
                      </span>
                      {typeof cat.product_count === 'number' && (
                        <span className="rounded-full bg-muted px-1.5 py-0.2 font-mono text-xs tabular-nums">
                          {cat.product_count}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void fetchCatalog({
                    catalogId: activeCatalogId ?? undefined,
                    query: search,
                  })
                }}
                className="flex items-center gap-1.5"
              >
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter products or SKU..."
                    className="h-9 w-52 pl-8 text-xs"
                  />
                </div>
                <Button type="submit" variant="outline" size="sm" className="h-9">
                  Filter
                </Button>
              </form>
            </div>

            {products.length > 0 ? (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {products.slice(0, 12).map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center gap-3 rounded-xl border border-border bg-card-2 p-2.5"
                  >
                    {p.image_url ? (
                      <img
                        src={p.image_url}
                        alt={p.name}
                        className="h-11 w-11 shrink-0 rounded-lg border border-border object-cover"
                      />
                    ) : (
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground">
                        <ShoppingCart className="h-4 w-4" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground" title={p.name}>
                        {p.name}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span className="truncate font-mono">SKU: {p.retailer_id}</span>
                        {p.price && (
                          <span className="shrink-0 font-mono font-medium text-foreground tabular-nums">
                            {p.price}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                No matching products returned for this catalog.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
