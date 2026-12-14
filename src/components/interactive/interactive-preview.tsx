"use client";

import { List, Package, Reply, ShoppingBag, ShoppingCart, Store } from "lucide-react";
import { cn } from "@/lib/utils";
import type { InteractiveMessagePayload } from "@/lib/whatsapp/interactive";

export interface InteractivePreviewLabels {
  /** Shown in place of an empty body. */
  body?: string;
  /** Shown in place of an untitled reply button. */
  button?: string;
  /** Shown in place of an empty list button label. */
  menu?: string;
}

export function InteractivePreview({
  payload,
  className,
  labels,
}: {
  payload: InteractiveMessagePayload;
  className?: string;
  labels?: InteractivePreviewLabels;
}) {
  const bodyLabel = labels?.body ?? "Message body…";
  const buttonLabel = labels?.button ?? "Button";
  const menuLabel = labels?.menu ?? "Menu";

  if (payload.kind === "order") {
    return (
      <div
        className={cn(
          "w-full max-w-[280px] overflow-hidden rounded-lg bg-card text-foreground shadow-sm ring-1 ring-border",
          className,
        )}
      >
        <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
            <ShoppingCart className="h-3.5 w-3.5 text-primary" />
            WhatsApp Cart Order
          </span>
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {payload.items.reduce((s, it) => s + it.quantity, 0)} items
          </span>
        </div>
        <div className="divide-y divide-border/70 px-3 py-1.5">
          {payload.items.map((item, i) => (
            <div
              key={`${item.product_retailer_id}-${i}`}
              className="flex items-center justify-between gap-2 py-1.5 text-xs"
            >
              <span className="min-w-0 truncate font-medium text-foreground">
                {item.name ?? item.product_retailer_id}
              </span>
              <span className="shrink-0 whitespace-nowrap font-mono tabular-nums text-muted-foreground">
                {item.quantity} × {item.item_price.toFixed(2)} {item.currency}
              </span>
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between border-t border-border bg-muted/30 px-3 py-2 text-xs font-semibold">
          <span>Total</span>
          <span className="font-mono tabular-nums">
            {payload.total_amount.toFixed(2)} {payload.currency}
          </span>
        </div>
        {payload.text && (
          <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
            “{payload.text}”
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "w-full max-w-[260px] overflow-hidden rounded-lg bg-card text-foreground shadow-sm ring-1 ring-border",
        className,
      )}
    >
      {payload.kind === "product" && (
        <div className="flex items-center gap-2 border-b border-border bg-muted/40 px-3 py-2">
          <Package className="h-4 w-4 shrink-0 text-primary" />
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-foreground">
              {payload.product_name || payload.product_retailer_id || "Select product"}
            </p>
            {payload.product_retailer_id && (
              <p className="truncate font-mono text-[11px] text-muted-foreground">
                SKU: {payload.product_retailer_id}
              </p>
            )}
          </div>
        </div>
      )}

      <div className="px-3 py-2">
        {payload.header ? (
          <p className="mb-1 break-words text-sm font-semibold">
            {payload.header}
          </p>
        ) : null}
        {(payload.body || payload.kind !== "product") && (
          <p className="whitespace-pre-wrap break-words text-sm">
            {payload.body || (
              <span className="text-muted-foreground">{bodyLabel}</span>
            )}
          </p>
        )}
        {payload.footer ? (
          <p className="mt-1 break-words text-[11px] text-muted-foreground">
            {payload.footer}
          </p>
        ) : null}
      </div>

      {payload.kind === "buttons" && (
        <div className="flex flex-col border-t border-border">
          {payload.buttons.map((b, i) => (
            <button
              key={b.id || i}
              type="button"
              disabled
              className="flex items-center justify-center gap-1.5 border-t border-border py-2 text-sm font-medium text-primary first:border-t-0"
            >
              <Reply className="h-3.5 w-3.5" />
              <span className="truncate">{b.title || buttonLabel}</span>
            </button>
          ))}
        </div>
      )}

      {payload.kind === "list" && (
        <button
          type="button"
          disabled
          className="flex w-full items-center justify-center gap-1.5 border-t border-border py-2 text-sm font-medium text-primary"
        >
          <List className="h-3.5 w-3.5" />
          <span className="truncate">{payload.button_label || menuLabel}</span>
        </button>
      )}

      {payload.kind === "catalog" && (
        <div className="flex items-center justify-center gap-1.5 border-t border-border py-2 text-sm font-medium text-primary">
          <Store className="h-3.5 w-3.5" />
          <span>View catalog</span>
        </div>
      )}

      {payload.kind === "product" && (
        <div className="flex items-center justify-center gap-1.5 border-t border-border py-2 text-sm font-medium text-primary">
          <ShoppingBag className="h-3.5 w-3.5" />
          <span>View</span>
        </div>
      )}

      {payload.kind === "product_list" && (
        <div className="flex items-center justify-center gap-1.5 border-t border-border py-2 text-sm font-medium text-primary">
          <ShoppingBag className="h-3.5 w-3.5" />
          <span>
            View items (
            {payload.sections.reduce((n, s) => n + s.product_retailer_ids.length, 0)})
          </span>
        </div>
      )}
    </div>
  );
}
