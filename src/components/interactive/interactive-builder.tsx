"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { slugify } from "@/components/flows/shared";
import { getT } from "@/lib/i18n/translate";
import { INTERACTIVE_LIMITS } from "@/lib/whatsapp/meta-api";
import type { MetaCatalogProduct } from "@/lib/whatsapp/catalog-api";
import {
  validateInteractivePayload,
  type InteractiveButtonsPayload,
  type InteractiveCatalogPayload,
  type InteractiveListPayload,
  type InteractiveMessagePayload,
  type InteractiveProductListPayload,
  type InteractiveProductPayload,
} from "@/lib/whatsapp/interactive";
import { InteractivePreview } from "./interactive-preview";

// ------------------------------------------------------------
// Blank payload factories — used to seed a fresh builder and to
// switch kind without losing the shared body/header/footer.
// ------------------------------------------------------------

/**
 * Generate an id that doesn't collide with any already in use. A plain
 * count-based id (`btn_${length+1}`) regenerates an existing id after a
 * middle item is removed, which then trips the duplicate-id validator and
 * silently blocks sending. Increment past any taken id instead.
 */
function nextId(existing: string[], prefix: string): string {
  const taken = new Set(existing);
  let n = existing.length + 1;
  while (taken.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

export function blankButtonsPayload(): InteractiveButtonsPayload {
  return {
    kind: "buttons",
    body: "",
    buttons: [{ id: "btn_1", title: "" }],
  };
}

export function blankListPayload(): InteractiveListPayload {
  return {
    kind: "list",
    body: "",
    button_label: getT("Interactive")("defaultListButton"),
    sections: [{ title: "", rows: [{ id: "row_1", title: "" }] }],
  };
}

export function blankCatalogPayload(): InteractiveCatalogPayload {
  return {
    kind: "catalog",
    body: "Browse our catalog and add items to your cart.",
    footer: "",
    thumbnail_product_retailer_id: "",
  };
}

export function blankProductPayload(catalogId = ""): InteractiveProductPayload {
  return {
    kind: "product",
    catalog_id: catalogId,
    product_retailer_id: "",
    body: "",
    footer: "",
  };
}

export function blankProductListPayload(catalogId = ""): InteractiveProductListPayload {
  return {
    kind: "product_list",
    catalog_id: catalogId,
    header: "Featured Products",
    body: "Choose products below to view details or add to your cart.",
    footer: "",
    sections: [{ title: "Popular", product_retailer_ids: [""] }],
  };
}

interface InteractiveBuilderProps {
  value: InteractiveMessagePayload;
  onChange: (payload: InteractiveMessagePayload) => void;
  /** Show the live WhatsApp-style preview beside the form. Default true. */
  showPreview?: boolean;
}

/**
 * Controlled builder for a WhatsApp interactive message (reply buttons
 * or list). Enforces Meta's char limits inline (maxLength + counters)
 * and surfaces a single validation error via `validateInteractivePayload`
 * — the same check the server runs before sending. Shared by the inbox
 * composer, the automation Send node, and the quick-replies manager.
 */
export function InteractiveBuilder({
  value,
  onChange,
  showPreview = true,
}: InteractiveBuilderProps) {
  const t = useTranslations("Interactive");
  const [advanced, setAdvanced] = useState(false);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [defaultCatalogId, setDefaultCatalogId] = useState("");
  const [catalogProducts, setCatalogProducts] = useState<MetaCatalogProduct[]>([]);
  const validation = validateInteractivePayload(value);

  const isCommerceKind =
    value.kind === "catalog" ||
    value.kind === "product" ||
    value.kind === "product_list";

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    if (!isCommerceKind || catalogLoaded) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/whatsapp/catalog");
        const data = (await res.json().catch(() => null)) as {
          active_catalog_id?: string | null;
          products?: MetaCatalogProduct[];
        } | null;
        if (!active) return;
        setCatalogLoaded(true);
        setCatalogLoading(false);
        if (res.ok && data) {
          const cid = data.active_catalog_id ?? "";
          setDefaultCatalogId(cid);
          setCatalogProducts(Array.isArray(data.products) ? data.products : []);
          if (
            cid &&
            (value.kind === "product" || value.kind === "product_list") &&
            !value.catalog_id
          ) {
            onChangeRef.current({ ...value, catalog_id: cid });
          }
        }
      } catch {
        if (active) {
          setCatalogLoaded(true);
          setCatalogLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [isCommerceKind, catalogLoaded, value]);

  const setField = (patch: Partial<InteractiveMessagePayload>) =>
    onChange({ ...value, ...patch } as InteractiveMessagePayload);

  const switchKind = (kind: "buttons" | "list" | "catalog" | "product" | "product_list") => {
    if (kind === value.kind) return;
    if (!catalogLoaded && (kind === "catalog" || kind === "product" || kind === "product_list")) {
      setCatalogLoading(true);
    }
    const shared = { body: value.body ?? "", header: value.header, footer: value.footer };
    if (kind === "buttons") {
      onChange({ ...blankButtonsPayload(), ...shared });
    } else if (kind === "list") {
      onChange({ ...blankListPayload(), ...shared });
    } else if (kind === "catalog") {
      onChange({ ...blankCatalogPayload(), body: shared.body || blankCatalogPayload().body, footer: shared.footer });
    } else if (kind === "product") {
      onChange({ ...blankProductPayload(defaultCatalogId), body: shared.body, footer: shared.footer });
    } else {
      onChange({
        ...blankProductListPayload(defaultCatalogId),
        header: shared.header || "Featured Products",
        body: shared.body || blankProductListPayload().body,
        footer: shared.footer,
      });
    }
  };

  return (
    // Editor and preview sit side by side only when the SPACE WE WERE
    // GIVEN can hold both — a container query, not a viewport one.
    <div className="@container">
      <div className="flex flex-col gap-4 @2xl:flex-row">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          {/* Kind toggle */}
          <div className="flex flex-wrap gap-1.5">
            <KindButton
              active={value.kind === "buttons"}
              label={t("replyButtons")}
              onClick={() => switchKind("buttons")}
            />
            <KindButton
              active={value.kind === "list"}
              label={t("list")}
              onClick={() => switchKind("list")}
            />
            <KindButton
              active={value.kind === "catalog"}
              label={t("catalog")}
              onClick={() => switchKind("catalog")}
            />
            <KindButton
              active={value.kind === "product"}
              label={t("product")}
              onClick={() => switchKind("product")}
            />
            <KindButton
              active={value.kind === "product_list"}
              label={t("productList")}
              onClick={() => switchKind("product_list")}
            />
          </div>

          {value.kind !== "product" && (
            <Field label={t("body")} counter={`${(value.body ?? "").length}/${INTERACTIVE_LIMITS.bodyMaxLength}`}>
              <Textarea
                value={value.body ?? ""}
                maxLength={INTERACTIVE_LIMITS.bodyMaxLength}
                onChange={(e) => setField({ body: e.target.value })}
                placeholder={t("bodyPlaceholder")}
                className="min-h-20 bg-muted text-foreground"
              />
            </Field>
          )}

          {value.kind === "product" && (
            <Field label={`${t("body")} (optional)`} counter={`${(value.body ?? "").length}/${INTERACTIVE_LIMITS.bodyMaxLength}`}>
              <Textarea
                value={value.body ?? ""}
                maxLength={INTERACTIVE_LIMITS.bodyMaxLength}
                onChange={(e) => setField({ body: e.target.value })}
                placeholder="Optional message shown with the product card"
                className="min-h-16 bg-muted text-foreground"
              />
            </Field>
          )}

          <div className="grid grid-cols-2 gap-2">
            {(value.kind === "buttons" || value.kind === "list" || value.kind === "product_list") && (
              <Field
                label={value.kind === "product_list" ? "Header (required)" : t("header")}
                counter={`${(value.header ?? "").length}/${INTERACTIVE_LIMITS.headerTextMaxLength}`}
              >
                <Input
                  value={value.header ?? ""}
                  maxLength={INTERACTIVE_LIMITS.headerTextMaxLength}
                  onChange={(e) => setField({ header: e.target.value })}
                  className="bg-muted text-foreground"
                />
              </Field>
            )}
            <Field
              label={t("footer")}
              counter={`${(value.footer ?? "").length}/${INTERACTIVE_LIMITS.footerMaxLength}`}
            >
              <Input
                value={value.footer ?? ""}
                maxLength={INTERACTIVE_LIMITS.footerMaxLength}
                onChange={(e) => setField({ footer: e.target.value })}
                className="bg-muted text-foreground"
              />
            </Field>
          </div>

          {value.kind === "buttons" && (
            <ButtonsEditor value={value} onChange={onChange} advanced={advanced} />
          )}
          {value.kind === "list" && (
            <ListEditor value={value} onChange={onChange} advanced={advanced} />
          )}
          {value.kind === "catalog" && (
            <CatalogEditor
              value={value}
              onChange={onChange}
              products={catalogProducts}
              loading={catalogLoading}
            />
          )}
          {value.kind === "product" && (
            <ProductEditor
              value={value}
              onChange={onChange}
              products={catalogProducts}
              loading={catalogLoading}
            />
          )}
          {value.kind === "product_list" && (
            <ProductListEditor
              value={value}
              onChange={onChange}
              products={catalogProducts}
              loading={catalogLoading}
            />
          )}

          {(value.kind === "buttons" || value.kind === "list") && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={advanced}
                onChange={(e) => setAdvanced(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />
              {t("showIds")}
            </label>
          )}

          {!validation.ok && (
            <p className="text-xs text-red-400">{validation.error}</p>
          )}
        </div>

        {showPreview && (
          <div className="flex shrink-0 flex-col gap-1.5 @2xl:w-[280px]">
            <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {t("preview")}
            </span>
            <div className="rounded-lg bg-muted/40 p-3">
              <InteractivePreview
                payload={value}
                labels={{
                  body: t("previewBody"),
                  button: t("previewButton"),
                  menu: t("previewMenu"),
                }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// Buttons editor
// ------------------------------------------------------------

function ButtonsEditor({
  value,
  onChange,
  advanced,
}: {
  value: InteractiveButtonsPayload;
  onChange: (p: InteractiveMessagePayload) => void;
  advanced: boolean;
}) {
  const t = useTranslations("Interactive");
  const buttons = value.buttons;
  const update = (idx: number, patch: Partial<InteractiveButtonsPayload["buttons"][number]>) =>
    onChange({
      ...value,
      buttons: buttons.map((b, i) => (i === idx ? { ...b, ...patch } : b)),
    });
  const add = () =>
    onChange({
      ...value,
      buttons: [
        ...buttons,
        { id: nextId(buttons.map((b) => b.id), "btn_"), title: "" },
      ],
    });
  const remove = (idx: number) =>
    onChange({ ...value, buttons: buttons.filter((_, i) => i !== idx) });

  return (
    <div>
      <label className="mb-2 block text-xs text-muted-foreground">
        {t("buttonsCount", { count: buttons.length, max: INTERACTIVE_LIMITS.maxButtons })}
      </label>
      <div className="flex flex-col gap-2">
        {buttons.map((b, i) => (
          <div
            key={b.id || `btn-${i}`}
            className="flex items-center gap-2 rounded-md border border-border bg-muted/40 p-2"
          >
            {advanced && (
              <Input
                value={b.id}
                onChange={(e) => update(i, { id: slugify(e.target.value, `btn_${i + 1}`) })}
                placeholder={t("idPlaceholder")}
                className="w-28 bg-muted font-mono text-xs"
              />
            )}
            <Input
              value={b.title}
              maxLength={INTERACTIVE_LIMITS.buttonTitleMaxLength}
              onChange={(e) => update(i, { title: e.target.value })}
              placeholder={t("buttonLabelPlaceholder")}
              className="flex-1 bg-muted"
            />
            <span className="w-10 shrink-0 text-right text-[10px] text-muted-foreground">
              {b.title.length}/{INTERACTIVE_LIMITS.buttonTitleMaxLength}
            </span>
            {buttons.length > 1 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => remove(i)}
                className="text-red-400 hover:bg-red-500/10 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        ))}
      </div>
      {buttons.length < INTERACTIVE_LIMITS.maxButtons && (
        <Button variant="ghost" size="sm" onClick={add} className="mt-2">
          <Plus className="h-3.5 w-3.5" />
          {t("addButton")}
        </Button>
      )}
    </div>
  );
}

// ------------------------------------------------------------
// List editor
// ------------------------------------------------------------

function ListEditor({
  value,
  onChange,
  advanced,
}: {
  value: InteractiveListPayload;
  onChange: (p: InteractiveMessagePayload) => void;
  advanced: boolean;
}) {
  const t = useTranslations("Interactive");
  const sections = value.sections;
  const totalRows = sections.reduce((n, s) => n + s.rows.length, 0);
  const allRowIds = () => sections.flatMap((s) => s.rows.map((r) => r.id));

  const updateSection = (sIdx: number, patch: Partial<InteractiveListPayload["sections"][number]>) =>
    onChange({
      ...value,
      sections: sections.map((s, i) => (i === sIdx ? { ...s, ...patch } : s)),
    });
  const updateRow = (
    sIdx: number,
    rIdx: number,
    patch: Partial<InteractiveListPayload["sections"][number]["rows"][number]>,
  ) =>
    onChange({
      ...value,
      sections: sections.map((s, i) =>
        i === sIdx
          ? { ...s, rows: s.rows.map((r, j) => (j === rIdx ? { ...r, ...patch } : r)) }
          : s,
      ),
    });
  const addRow = (sIdx: number) =>
    onChange({
      ...value,
      sections: sections.map((s, i) =>
        i === sIdx
          ? { ...s, rows: [...s.rows, { id: nextId(allRowIds(), "row_"), title: "" }] }
          : s,
      ),
    });
  const removeRow = (sIdx: number, rIdx: number) =>
    onChange({
      ...value,
      sections: sections.map((s, i) =>
        i === sIdx ? { ...s, rows: s.rows.filter((_, j) => j !== rIdx) } : s,
      ),
    });
  const addSection = () =>
    onChange({
      ...value,
      sections: [
        ...sections,
        { title: "", rows: [{ id: nextId(allRowIds(), "row_"), title: "" }] },
      ],
    });
  const removeSection = (sIdx: number) =>
    onChange({ ...value, sections: sections.filter((_, i) => i !== sIdx) });

  return (
    <div className="flex flex-col gap-3">
      <Field label={t("listButtonLabel")} counter={`${value.button_label.length}/${INTERACTIVE_LIMITS.buttonTitleMaxLength}`}>
        <Input
          value={value.button_label}
          maxLength={INTERACTIVE_LIMITS.buttonTitleMaxLength}
          onChange={(e) => onChange({ ...value, button_label: e.target.value })}
          className="bg-muted text-foreground"
        />
      </Field>

      <label className="block text-xs text-muted-foreground">
        {t("rowsCount", { count: totalRows, max: INTERACTIVE_LIMITS.maxListRowsTotal })}
      </label>

      {sections.map((section, sIdx) => (
        <div key={sIdx} className="rounded-md border border-border bg-muted/40 p-2">
          <div className="mb-2 flex items-center gap-2">
            <Input
              value={section.title ?? ""}
              maxLength={INTERACTIVE_LIMITS.listRowTitleMaxLength}
              onChange={(e) => updateSection(sIdx, { title: e.target.value })}
              placeholder={t("sectionTitlePlaceholder")}
              className="flex-1 bg-muted text-xs"
            />
            {sections.length > 1 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => removeSection(sIdx)}
                className="text-red-400 hover:bg-red-500/10 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
          <div className="flex flex-col gap-2">
            {section.rows.map((row, rIdx) => (
              <div key={row.id || `row-${sIdx}-${rIdx}`} className="rounded border border-border bg-card p-2">
                <div className="flex items-center gap-2">
                  {advanced && (
                    <Input
                      value={row.id}
                      onChange={(e) =>
                        updateRow(sIdx, rIdx, { id: slugify(e.target.value, `row_${rIdx + 1}`) })
                      }
                      placeholder={t("idPlaceholder")}
                      className="w-24 bg-muted font-mono text-xs"
                    />
                  )}
                  <Input
                    value={row.title}
                    maxLength={INTERACTIVE_LIMITS.listRowTitleMaxLength}
                    onChange={(e) => updateRow(sIdx, rIdx, { title: e.target.value })}
                    placeholder={t("rowTitlePlaceholder")}
                    className="flex-1 bg-muted"
                  />
                  <span className="w-10 shrink-0 text-right text-[10px] text-muted-foreground">
                    {row.title.length}/{INTERACTIVE_LIMITS.listRowTitleMaxLength}
                  </span>
                  {totalRows > 1 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => removeRow(sIdx, rIdx)}
                      className="text-red-400 hover:bg-red-500/10 hover:text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
                <Input
                  value={row.description ?? ""}
                  maxLength={INTERACTIVE_LIMITS.listRowDescriptionMaxLength}
                  onChange={(e) => updateRow(sIdx, rIdx, { description: e.target.value })}
                  placeholder={t("rowDescriptionPlaceholder")}
                  className="mt-2 bg-muted text-xs"
                />
              </div>
            ))}
          </div>
          {totalRows < INTERACTIVE_LIMITS.maxListRowsTotal && (
            <Button variant="ghost" size="sm" onClick={() => addRow(sIdx)} className="mt-2">
              <Plus className="h-3.5 w-3.5" />
              {t("addRow")}
            </Button>
          )}
        </div>
      ))}

      {sections.length < INTERACTIVE_LIMITS.maxListSections &&
        totalRows < INTERACTIVE_LIMITS.maxListRowsTotal && (
          <Button variant="ghost" size="sm" onClick={addSection}>
            <Plus className="h-3.5 w-3.5" />
            {t("addSection")}
          </Button>
        )}
    </div>
  );
}

// ------------------------------------------------------------
// Commerce Catalog / Product editors
// ------------------------------------------------------------

function CatalogEditor({
  value,
  onChange,
  products,
  loading,
}: {
  value: InteractiveCatalogPayload;
  onChange: (p: InteractiveMessagePayload) => void;
  products: MetaCatalogProduct[];
  loading: boolean;
}) {
  return (
    <div className="space-y-2.5 rounded-md border border-border bg-muted/30 p-2.5">
      <Field label="Thumbnail product SKU (optional)">
        <Input
          value={value.thumbnail_product_retailer_id ?? ""}
          onChange={(e) =>
            onChange({ ...value, thumbnail_product_retailer_id: e.target.value })
          }
          placeholder="e.g. SKU-1001"
          className="bg-muted font-mono text-xs text-foreground"
        />
      </Field>
      <ProductQuickPick
        products={products}
        loading={loading}
        selectedSku={value.thumbnail_product_retailer_id}
        onPick={(p) =>
          onChange({ ...value, thumbnail_product_retailer_id: p.retailer_id })
        }
      />
    </div>
  );
}

function ProductEditor({
  value,
  onChange,
  products,
  loading,
}: {
  value: InteractiveProductPayload;
  onChange: (p: InteractiveMessagePayload) => void;
  products: MetaCatalogProduct[];
  loading: boolean;
}) {
  return (
    <div className="space-y-2.5 rounded-md border border-border bg-muted/30 p-2.5">
      <div className="grid grid-cols-2 gap-2">
        <Field label="Catalog ID">
          <Input
            value={value.catalog_id}
            onChange={(e) => onChange({ ...value, catalog_id: e.target.value })}
            placeholder="Meta Catalog ID"
            className="bg-muted font-mono text-xs text-foreground"
          />
        </Field>
        <Field label="Product SKU">
          <Input
            value={value.product_retailer_id}
            onChange={(e) =>
              onChange({ ...value, product_retailer_id: e.target.value, product_name: undefined })
            }
            placeholder="SKU-1001"
            className="bg-muted font-mono text-xs text-foreground"
          />
        </Field>
      </div>
      <ProductQuickPick
        products={products}
        loading={loading}
        selectedSku={value.product_retailer_id}
        onPick={(p) =>
          onChange({
            ...value,
            product_retailer_id: p.retailer_id,
            product_name: p.name,
          })
        }
      />
    </div>
  );
}

function ProductListEditor({
  value,
  onChange,
  products,
  loading,
}: {
  value: InteractiveProductListPayload;
  onChange: (p: InteractiveMessagePayload) => void;
  products: MetaCatalogProduct[];
  loading: boolean;
}) {
  const sections = value.sections;
  const updateSection = (idx: number, patch: Partial<InteractiveProductListPayload["sections"][number]>) =>
    onChange({
      ...value,
      sections: sections.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    });

  return (
    <div className="space-y-2.5 rounded-md border border-border bg-muted/30 p-2.5">
      <Field label="Catalog ID">
        <Input
          value={value.catalog_id}
          onChange={(e) => onChange({ ...value, catalog_id: e.target.value })}
          placeholder="Meta Catalog ID"
          className="bg-muted font-mono text-xs text-foreground"
        />
      </Field>
      {sections.map((section, idx) => (
        <div key={idx} className="space-y-2 rounded border border-border bg-card p-2">
          <div className="flex items-center gap-2">
            <Input
              value={section.title}
              maxLength={24}
              onChange={(e) => updateSection(idx, { title: e.target.value })}
              placeholder="Section title"
              className="flex-1 bg-muted text-xs"
            />
            {sections.length > 1 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  onChange({
                    ...value,
                    sections: sections.filter((_, i) => i !== idx),
                  })
                }
                className="text-red-400 hover:bg-red-500/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
          <Input
            value={section.product_retailer_ids.join(", ")}
            onChange={(e) =>
              updateSection(idx, {
                product_retailer_ids: e.target.value
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
            placeholder="Product SKUs comma-separated (SKU-1, SKU-2)"
            className="bg-muted font-mono text-xs"
          />
          {products.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {products.slice(0, 8).map((p) => {
                const included = section.product_retailer_ids.includes(p.retailer_id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      const clean = section.product_retailer_ids.filter(Boolean);
                      const next = included
                        ? clean.filter((sku) => sku !== p.retailer_id)
                        : [...clean, p.retailer_id];
                      updateSection(idx, { product_retailer_ids: next.length ? next : [""] });
                    }}
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[11px] transition-colors",
                      included
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border bg-muted text-muted-foreground hover:text-foreground",
                    )}
                    title={p.retailer_id}
                  >
                    {p.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ))}
      {sections.length < 10 && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() =>
            onChange({
              ...value,
              sections: [...sections, { title: "More", product_retailer_ids: [""] }],
            })
          }
        >
          <Plus className="mr-1 h-3.5 w-3.5" /> Add section
        </Button>
      )}
      {loading && (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading Meta catalog products…
        </div>
      )}
    </div>
  );
}

function ProductQuickPick({
  products,
  loading,
  selectedSku,
  onPick,
}: {
  products: MetaCatalogProduct[];
  loading: boolean;
  selectedSku?: string;
  onPick: (product: MetaCatalogProduct) => void;
}) {
  if (loading) {
    return (
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading products from Meta feed…
      </div>
    );
  }
  if (products.length === 0) return null;
  return (
    <div className="space-y-1">
      <p className="text-[11px] text-muted-foreground">Quick pick from Commerce Manager:</p>
      <div className="flex flex-wrap gap-1.5">
        {products.slice(0, 8).map((p) => {
          const active = selectedSku === p.retailer_id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onPick(p)}
              title={p.retailer_id}
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                active
                  ? "border-primary bg-primary/10 font-medium text-foreground"
                  : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {p.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// Small presentational helpers
// ------------------------------------------------------------

function KindButton({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex-1 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors",
        active
          ? "border-primary bg-primary/10 text-primary"
          : "border-border bg-muted text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </button>
  );
}

function Field({
  label,
  counter,
  children,
}: {
  label: string;
  counter?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <label className="text-xs text-muted-foreground">{label}</label>
        {counter && <span className="text-[10px] text-muted-foreground">{counter}</span>}
      </div>
      {children}
    </div>
  );
}
