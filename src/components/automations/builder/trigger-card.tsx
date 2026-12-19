"use client"

import { useEffect, useState } from "react"
import type { useTranslations } from "next-intl"
import { ChevronDown, Zap } from "lucide-react"

import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import type {
  AutomationTriggerType,
  KeywordMatchTriggerConfig,
} from "@/types"
import { TRIGGER_OPTIONS } from "./step-meta"
import {
  DealPipelineFields,
  FieldBlock,
  SELECT_CLASS,
  TagSelect,
  useResources,
} from "./builder-resources"

const TRIGGER_FALLBACK: Record<string, { label: string; hint: string }> = {
  deal_stage_changed: {
    label: "Deal stage changed",
    hint: "Fires when a deal moves into a selected pipeline stage.",
  },
  deal_status_changed: {
    label: "Deal status changed",
    hint: "Fires when a deal is marked Won or Lost.",
  },
}

function triggerLabel(
  t: ReturnType<typeof useTranslations>,
  type: AutomationTriggerType,
): string {
  const key = `triggers.${type}.label`
  return t.has?.(key) ? t(key) : (TRIGGER_FALLBACK[type]?.label ?? type)
}

function triggerHint(
  t: ReturnType<typeof useTranslations>,
  type: AutomationTriggerType,
): string {
  const key = `triggers.${type}.hint`
  return t.has?.(key) ? t(key) : (TRIGGER_FALLBACK[type]?.hint ?? "")
}

// ------------------------------------------------------------
// Trigger card
// ------------------------------------------------------------

export function TriggerCard({
  type,
  config,
  onTypeChange,
  onConfigChange,
  t,
}: {
  type: AutomationTriggerType
  config: Record<string, unknown>
  onTypeChange: (t: AutomationTriggerType) => void
  onConfigChange: (c: Record<string, unknown>) => void
  t: ReturnType<typeof useTranslations>
}) {
  const [open, setOpen] = useState(false)
  return (
    // Card width: full on mobile, fixed 320px on sm+. The canvas wrapper
    // (max-w-2xl + px-4) keeps this tidy on tablet/desktop.
    <div className="z-10 w-full max-w-[320px] sm:w-80">
      <div className="rounded-lg border border-border border-l-4 border-l-blue-500 bg-card shadow-lg">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center gap-3 px-4 py-3 text-left"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-blue-500/10 text-blue-400">
            <Zap className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] uppercase tracking-wide text-blue-300">{t("trigger")}</div>
            <div className="truncate text-sm font-medium text-foreground">
              {triggerLabel(t, type)}
            </div>
          </div>
          <ChevronDown
            className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-180")}
          />
        </button>
        {open && (
          <div className="space-y-3 border-t border-border px-4 py-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                {t("triggerType")}
              </label>
              <select
                value={type}
                onChange={(e) => onTypeChange(e.target.value as AutomationTriggerType)}
                className={SELECT_CLASS}
              >
                {TRIGGER_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {triggerLabel(t, o.value)}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {triggerHint(t, type)}
              </p>
            </div>
            {type === "keyword_match" && (
              <KeywordMatchConfig
                config={config as unknown as KeywordMatchTriggerConfig}
                onChange={onConfigChange}
                t={t}
              />
            )}
            {type === "interactive_reply" && (
              <InteractiveReplyConfig config={config} onChange={onConfigChange} t={t} />
            )}
            {type === "tag_added" && (
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  {t("config.tagLabel")}
                </label>
                <TagSelect
                  value={(config.tag_id as string) ?? ""}
                  onChange={(v) => onConfigChange({ ...config, tag_id: v })}
                  t={t}
                />
              </div>
            )}
            {type === "time_based" && (
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  {t("schedule")}
                </label>
                <Input
                  placeholder={t("schedulePlaceholder")}
                  value={(config.schedule as string) ?? ""}
                  onChange={(e) =>
                    onConfigChange({ ...config, schedule: e.target.value })
                  }
                  className="bg-muted text-foreground"
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {t("scheduleHint")}
                </p>
              </div>
            )}
            {type === "deal_stage_changed" && (
              <DealStageChangedConfig config={config} onChange={onConfigChange} t={t} />
            )}
            {type === "deal_status_changed" && (
              <DealStatusChangedConfig config={config} onChange={onConfigChange} t={t} />
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function KeywordMatchConfig({
  config,
  onChange,
  t,
}: {
  config: KeywordMatchTriggerConfig
  onChange: (c: Record<string, unknown>) => void
  t: ReturnType<typeof useTranslations>
}) {
  const keywords = config?.keywords ?? []
  // Keep a local draft string so the comma and trailing space aren't
  // stripped on every keystroke (which made multi-word, comma-separated
  // entry like "SEO, search engine optimization" impossible to type).
  // We only parse into the keywords array on blur, then re-display the
  // cleaned, rejoined form. Seeded once on mount; this component remounts
  // when the trigger type changes, so the seed stays in sync.
  const [draft, setDraft] = useState(keywords.join(", "))

  // Persist the default the <select> displays. The dropdown falls back to
  // "contains" for display, but leaving it untouched would otherwise omit
  // match_type from the saved config — and activation validation then
  // rejected it (trigger.match_type). Seed once on mount; the component
  // remounts when the trigger type changes, matching the keywords draft.
  useEffect(() => {
    if (config?.match_type == null) {
      onChange({ ...config, match_type: "contains" })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function commit() {
    const parsed = draft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    setDraft(parsed.join(", "))
    onChange({ ...config, keywords: parsed })
  }

  return (
    <div className="space-y-2">
      <div>
        <label className="mb-1 block text-xs font-medium text-muted-foreground">
          {t("keywords")}
        </label>
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              commit()
            }
          }}
          placeholder={t("keywordsHint")}
          className="bg-muted text-foreground"
        />
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-muted-foreground">
          {t("config.matchType")}
        </label>
        <select
          value={config?.match_type ?? "contains"}
          onChange={(e) =>
            onChange({
              ...config,
              match_type: e.target.value as "exact" | "contains" | "word",
            })
          }
          className="w-full rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground focus:outline-none"
        >
          <option value="contains">{t("config.matchContains")}</option>
          <option value="word">{t("config.matchWord")}</option>
          <option value="exact">{t("config.matchExact")}</option>
        </select>
        {/* Only worth explaining for `word` — "contains" and "exact" read
            for themselves, and this is the one that changes which messages
            fire an automation in a way that isn't obvious. */}
        {config?.match_type === "word" && (
          <p className="mt-1 text-xs text-muted-foreground">
            {t("config.matchWordHint")}
          </p>
        )}
      </div>
    </div>
  )
}

function InteractiveReplyConfig({
  config,
  onChange,
  t,
}: {
  config: Record<string, unknown>
  onChange: (c: Record<string, unknown>) => void
  t: ReturnType<typeof useTranslations>
}) {
  const ids = (config?.reply_ids as string[] | undefined) ?? []
  // Same local-draft-then-commit pattern as KeywordMatchConfig so
  // commas + spaces survive keystrokes.
  const [draft, setDraft] = useState(ids.join(", "))

  function commit() {
    const parsed = draft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    setDraft(parsed.join(", "))
    onChange({ ...config, reply_ids: parsed })
  }

  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-muted-foreground">
        {t("replyIds")}
      </label>
      <Input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault()
            commit()
          }
        }}
        placeholder={t("replyIdsHint")}
        className="bg-muted font-mono text-foreground"
      />
      <p className="mt-1 text-[11px] text-muted-foreground">{t("replyIdsHelp")}</p>
    </div>
  )
}

function DealStageChangedConfig({
  config,
  onChange,
  t,
}: {
  config: Record<string, unknown>
  onChange: (c: Record<string, unknown>) => void
  t: ReturnType<typeof useTranslations>
}) {
  const { stages } = useResources()
  const pipelineId = (config.pipeline_id as string) ?? ""
  const toStageId = (config.to_stage_id as string) ?? ""
  const fromStageId = (config.from_stage_id as string) ?? ""
  const pipelineStages = stages.filter((s) => s.pipeline_id === pipelineId)

  return (
    <div className="space-y-2">
      <DealPipelineFields
        pipelineId={pipelineId}
        stageId={toStageId}
        stageLabel={t.has?.("config.toStageLabel") ? t("config.toStageLabel") : "To stage"}
        onChange={(patch) =>
          onChange({
            ...config,
            pipeline_id: patch.pipeline_id,
            to_stage_id: patch.stage_id,
            ...(patch.pipeline_id !== pipelineId ? { from_stage_id: "" } : {}),
          })
        }
        t={t}
      />
      {pipelineStages.length > 0 && (
        <FieldBlock
          label={
            t.has?.("config.fromStageLabel")
              ? t("config.fromStageLabel")
              : "From stage (optional)"
          }
        >
          <select
            value={fromStageId}
            onChange={(e) =>
              onChange({
                ...config,
                from_stage_id: e.target.value || undefined,
              })
            }
            className={SELECT_CLASS}
          >
            <option value="">
              {t.has?.("config.anyStage") ? t("config.anyStage") : "Any stage"}
            </option>
            {pipelineStages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </FieldBlock>
      )}
    </div>
  )
}

function DealStatusChangedConfig({
  config,
  onChange,
  t,
}: {
  config: Record<string, unknown>
  onChange: (c: Record<string, unknown>) => void
  t: ReturnType<typeof useTranslations>
}) {
  const { pipelines } = useResources()
  const pipelineId = (config.pipeline_id as string) ?? ""
  const status = (config.status as string) ?? "won"

  useEffect(() => {
    if (config?.status == null) {
      onChange({ ...config, status: "won" })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="space-y-2">
      {pipelines.length > 0 && (
        <FieldBlock label={t("pipelines.pipelineLabel")}>
          <select
            value={pipelineId}
            onChange={(e) =>
              onChange({
                ...config,
                pipeline_id: e.target.value || undefined,
              })
            }
            className={SELECT_CLASS}
          >
            <option value="">
              {t.has?.("config.anyPipeline") ? t("config.anyPipeline") : "Any pipeline"}
            </option>
            {pipelines.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </FieldBlock>
      )}
      <FieldBlock label={t.has?.("config.dealStatusLabel") ? t("config.dealStatusLabel") : "New status"}>
        <select
          value={status}
          onChange={(e) => onChange({ ...config, status: e.target.value as "won" | "lost" })}
          className={SELECT_CLASS}
        >
          <option value="won">Won</option>
          <option value="lost">Lost</option>
        </select>
      </FieldBlock>
    </div>
  )
}
