// ============================================================
// Interactive message payload — shared shape + validation.
//
// The persisted, round-trippable representation of a WhatsApp
// interactive message (reply buttons, lists, catalog, products, or
// inbound order carts). Single source of truth used by builders,
// send-message core, engines, webhooks, and inbox bubbles.
// ============================================================

import { INTERACTIVE_LIMITS } from './meta-api'

export interface InteractiveButton {
  /** Stable id echoed back in the webhook when tapped. */
  id: string
  /** Visible label (≤ 20 chars per Meta). */
  title: string
}

export interface InteractiveButtonsPayload {
  kind: 'buttons'
  /** Body text shown above the buttons (≤ 1024 chars). */
  body: string
  /** Optional plain-text header (≤ 60 chars). */
  header?: string
  /** Optional grey footer line (≤ 60 chars). */
  footer?: string
  /** 1–3 buttons. */
  buttons: InteractiveButton[]
}

export interface InteractiveListRow {
  /** Stable id echoed back in the webhook when selected. */
  id: string
  /** Row title (≤ 24 chars per Meta). */
  title: string
  /** Optional secondary line (≤ 72 chars). */
  description?: string
}

export interface InteractiveListSection {
  /** Optional section header shown above its rows. */
  title?: string
  rows: InteractiveListRow[]
}

export interface InteractiveListPayload {
  kind: 'list'
  body: string
  header?: string
  footer?: string
  /** Label of the tap-to-expand button on the message bubble (≤ 20 chars). */
  button_label: string
  /** 1–10 rows TOTAL across all sections. */
  sections: InteractiveListSection[]
}

export interface InteractiveCatalogPayload {
  kind: 'catalog'
  body: string
  header?: string
  footer?: string
  /** Optional featured product SKU rendered on the catalog card thumbnail. */
  thumbnail_product_retailer_id?: string
}

export interface InteractiveProductPayload {
  kind: 'product'
  catalog_id: string
  product_retailer_id: string
  body?: string
  header?: string
  footer?: string
  /** Cached display name shown in the UI preview & inbox bubble. */
  product_name?: string
}

export interface InteractiveProductListSection {
  title: string
  product_retailer_ids: string[]
}

export interface InteractiveProductListPayload {
  kind: 'product_list'
  catalog_id: string
  header: string
  body: string
  footer?: string
  /** 1–10 sections, up to 30 products total across all sections per Meta. */
  sections: InteractiveProductListSection[]
}

export interface InteractiveOrderItem {
  product_retailer_id: string
  quantity: number
  item_price: number
  currency: string
  name?: string
}

export interface InteractiveOrderPayload {
  kind: 'order'
  catalog_id?: string
  text?: string
  body?: string
  header?: string
  footer?: string
  items: InteractiveOrderItem[]
  total_amount: number
  currency: string
}

export type InteractiveMessagePayload =
  | InteractiveButtonsPayload
  | InteractiveListPayload
  | InteractiveCatalogPayload
  | InteractiveProductPayload
  | InteractiveProductListPayload
  | InteractiveOrderPayload

export type InteractiveValidation =
  | { ok: true }
  | { ok: false; error: string }

function ok(): InteractiveValidation {
  return { ok: true }
}
function fail(error: string): InteractiveValidation {
  return { ok: false, error }
}

function validateHeaderFooter(
  header: string | undefined,
  footer: string | undefined,
): InteractiveValidation {
  if (header && header.length > INTERACTIVE_LIMITS.headerTextMaxLength) {
    return fail(
      `Header exceeds the ${INTERACTIVE_LIMITS.headerTextMaxLength}-character limit.`,
    )
  }
  if (footer && footer.length > INTERACTIVE_LIMITS.footerMaxLength) {
    return fail(
      `Footer exceeds the ${INTERACTIVE_LIMITS.footerMaxLength}-character limit.`,
    )
  }
  return ok()
}

const MAX_PRODUCT_LIST_TOTAL_ITEMS = 30
const MAX_PRODUCT_SECTION_TITLE_LENGTH = 24

/**
 * Validate an interactive payload against Meta's hard limits + our
 * structural rules (non-empty ids/titles, unique ids). Returns a result
 * object rather than throwing so API routes can map it to a 400 with a
 * user-facing message.
 */
export function validateInteractivePayload(
  payload: unknown,
): InteractiveValidation {
  if (!payload || typeof payload !== 'object') {
    return fail('Interactive message payload is required.')
  }
  const p = payload as Partial<InteractiveMessagePayload>

  if (p.kind === 'order') {
    return fail('Order payloads are inbound-only.')
  }

  const hf = validateHeaderFooter(p.header, p.footer)
  if (!hf.ok) return hf

  if (p.kind === 'product') {
    const prod = p as Partial<InteractiveProductPayload>
    if (typeof prod.catalog_id !== 'string' || prod.catalog_id.trim() === '') {
      return fail('Catalog ID is required for a product message.')
    }
    if (
      typeof prod.product_retailer_id !== 'string' ||
      prod.product_retailer_id.trim() === ''
    ) {
      return fail('Product SKU / retailer ID is required.')
    }
    if (prod.body && prod.body.length > INTERACTIVE_LIMITS.bodyMaxLength) {
      return fail(
        `Body text exceeds the ${INTERACTIVE_LIMITS.bodyMaxLength}-character limit.`,
      )
    }
    return ok()
  }

  if (typeof p.body !== 'string' || p.body.trim() === '') {
    return fail('Interactive message body text is required.')
  }
  if (p.body.length > INTERACTIVE_LIMITS.bodyMaxLength) {
    return fail(
      `Body text exceeds the ${INTERACTIVE_LIMITS.bodyMaxLength}-character limit.`,
    )
  }

  if (p.kind === 'buttons') {
    const buttons = (p as InteractiveButtonsPayload).buttons
    if (!Array.isArray(buttons) || buttons.length < 1) {
      return fail('Add at least one reply button.')
    }
    if (buttons.length > INTERACTIVE_LIMITS.maxButtons) {
      return fail(
        `A reply-button message allows at most ${INTERACTIVE_LIMITS.maxButtons} buttons.`,
      )
    }
    const seen = new Set<string>()
    for (const b of buttons) {
      if (!b || typeof b.id !== 'string' || b.id.trim() === '') {
        return fail('Every button needs an id.')
      }
      if (seen.has(b.id)) {
        return fail(`Duplicate button id "${b.id}".`)
      }
      seen.add(b.id)
      if (typeof b.title !== 'string' || b.title.trim() === '') {
        return fail('Every button needs a label.')
      }
      if (b.title.length > INTERACTIVE_LIMITS.buttonTitleMaxLength) {
        return fail(
          `Button label "${b.title}" exceeds the ${INTERACTIVE_LIMITS.buttonTitleMaxLength}-character limit.`,
        )
      }
    }
    return ok()
  }

  if (p.kind === 'list') {
    const list = p as InteractiveListPayload
    if (
      typeof list.button_label !== 'string' ||
      list.button_label.trim() === ''
    ) {
      return fail('The list needs a button label.')
    }
    if (list.button_label.length > INTERACTIVE_LIMITS.buttonTitleMaxLength) {
      return fail(
        `List button label exceeds the ${INTERACTIVE_LIMITS.buttonTitleMaxLength}-character limit.`,
      )
    }
    if (!Array.isArray(list.sections) || list.sections.length < 1) {
      return fail('Add at least one list section.')
    }
    if (list.sections.length > INTERACTIVE_LIMITS.maxListSections) {
      return fail(
        `A list allows at most ${INTERACTIVE_LIMITS.maxListSections} sections.`,
      )
    }
    const seen = new Set<string>()
    let total = 0
    for (const section of list.sections) {
      if (!section || !Array.isArray(section.rows)) {
        return fail('Every list section needs rows.')
      }
      for (const row of section.rows) {
        total++
        if (!row || typeof row.id !== 'string' || row.id.trim() === '') {
          return fail('Every list row needs an id.')
        }
        if (seen.has(row.id)) {
          return fail(`Duplicate list row id "${row.id}".`)
        }
        seen.add(row.id)
        if (typeof row.title !== 'string' || row.title.trim() === '') {
          return fail('Every list row needs a title.')
        }
        if (row.title.length > INTERACTIVE_LIMITS.listRowTitleMaxLength) {
          return fail(
            `List row title "${row.title}" exceeds the ${INTERACTIVE_LIMITS.listRowTitleMaxLength}-character limit.`,
          )
        }
        if (
          row.description &&
          row.description.length >
            INTERACTIVE_LIMITS.listRowDescriptionMaxLength
        ) {
          return fail(
            `List row description exceeds the ${INTERACTIVE_LIMITS.listRowDescriptionMaxLength}-character limit.`,
          )
        }
      }
    }
    if (total < 1) return fail('Add at least one list row.')
    if (total > INTERACTIVE_LIMITS.maxListRowsTotal) {
      return fail(
        `A list allows at most ${INTERACTIVE_LIMITS.maxListRowsTotal} rows in total.`,
      )
    }
    return ok()
  }

  if (p.kind === 'catalog') {
    const cat = p as InteractiveCatalogPayload
    if (
      cat.thumbnail_product_retailer_id !== undefined &&
      (typeof cat.thumbnail_product_retailer_id !== 'string' ||
        cat.thumbnail_product_retailer_id.trim().length > 100)
    ) {
      return fail('Thumbnail product SKU exceeds 100 characters.')
    }
    return ok()
  }

  if (p.kind === 'product_list') {
    const plist = p as InteractiveProductListPayload
    if (typeof plist.catalog_id !== 'string' || plist.catalog_id.trim() === '') {
      return fail('Catalog ID is required for a product list message.')
    }
    if (typeof plist.header !== 'string' || plist.header.trim() === '') {
      return fail('Product list messages require a header.')
    }
    if (!Array.isArray(plist.sections) || plist.sections.length < 1) {
      return fail('Add at least one product section.')
    }
    if (plist.sections.length > INTERACTIVE_LIMITS.maxListSections) {
      return fail(
        `A product list allows at most ${INTERACTIVE_LIMITS.maxListSections} sections.`,
      )
    }
    let total = 0
    for (const section of plist.sections) {
      if (!section || typeof section.title !== 'string' || section.title.trim() === '') {
        return fail('Every product section needs a title.')
      }
      if (section.title.length > MAX_PRODUCT_SECTION_TITLE_LENGTH) {
        return fail(
          `Product section title "${section.title}" exceeds the ${MAX_PRODUCT_SECTION_TITLE_LENGTH}-character limit.`,
        )
      }
      if (!Array.isArray(section.product_retailer_ids) || section.product_retailer_ids.length < 1) {
        return fail(`Section "${section.title}" needs at least one product SKU.`)
      }
      for (const sku of section.product_retailer_ids) {
        if (typeof sku !== 'string' || sku.trim() === '') {
          return fail(`Section "${section.title}" contains an empty product SKU.`)
        }
        total++
      }
    }
    if (total < 1) return fail('Add at least one product.')
    if (total > MAX_PRODUCT_LIST_TOTAL_ITEMS) {
      return fail(
        `A product list allows at most ${MAX_PRODUCT_LIST_TOTAL_ITEMS} products in total.`,
      )
    }
    return ok()
  }

  return fail('Interactive message must be buttons, list, catalog, product, or product list.')
}

/**
 * Short single-line summary used for `conversations.last_message_text`
 * and quick-reply list rows — the body, trimmed, or a sensible fallback.
 */
export function interactivePayloadPreviewText(
  payload: InteractiveMessagePayload,
): string {
  const body = payload.body?.trim()
  if (body) return body
  switch (payload.kind) {
    case 'buttons':
      return '[buttons]'
    case 'list':
      return '[list]'
    case 'catalog':
      return '[catalog]'
    case 'product':
      return payload.product_name?.trim() || `[product: ${payload.product_retailer_id}]`
    case 'product_list':
      return payload.header?.trim() || '[product list]'
    case 'order':
      return `Order (${payload.items.length} items · ${payload.total_amount} ${payload.currency})`
  }
}
