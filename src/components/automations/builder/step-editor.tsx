"use client"

import { useEffect, useRef, useState } from "react"
import { AudioLines, Loader2, Play } from "lucide-react"
import { toast } from "sonner"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { InteractiveBuilder } from "@/components/interactive/interactive-builder"
import {
  LEGACY_CONDITION_TIMEZONE,
  browserTimeZone,
  editConditionConfig,
  listTimeZones,
} from "@/lib/automations/time-of-day"
import { cn } from "@/lib/utils"
import type { BuilderStep } from "@/lib/automations/serialize-steps"
import { asInteractive, toStepConfig } from "./step-meta"
import {
  AgentSelect,
  ContactFieldSelect,
  DealPipelineFields,
  FieldBlock,
  SELECT_CLASS,
  SendTemplateFields,
  TagSelect,
  useResources,
} from "./builder-resources"

// ------------------------------------------------------------
// Per-step config editor
// ------------------------------------------------------------

function ConditionEditor({
  step,
  onChange,
}: {
  step: BuilderStep
  onChange: (s: BuilderStep) => void
}) {
  const t = useTranslations("Automations.builder")
  const cfg = step.step_config
  const set = (patch: Record<string, unknown>) =>
    onChange({ ...step, step_config: editConditionConfig(cfg, patch, browserTimeZone()) })
  const subject = (cfg.subject as string) ?? "tag_presence"
  const timezone = (cfg.timezone as string | undefined) ?? LEGACY_CONDITION_TIMEZONE

  return (
    <>
      <FieldBlock label={t("config.subjectLabel")}>
        <select
          value={subject}
          onChange={(e) => set({ subject: e.target.value })}
          className="w-full rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground"
        >
          <option value="tag_presence">{t("config.subjects.tag_presence")}</option>
          <option value="contact_field">{t("config.subjects.contact_field")}</option>
          <option value="message_content">{t("config.subjects.message_content")}</option>
          <option value="time_of_day">{t("config.subjects.time_of_day")}</option>
        </select>
      </FieldBlock>
      {subject !== "message_content" && (
        <FieldBlock label={t("config.operandLabel")}>
          <Input
            placeholder={
              subject === "time_of_day"
                ? t("config.placeholderTime")
                : subject === "contact_field"
                ? t("config.placeholderContact")
                : subject === "tag_presence"
                ? t("config.placeholderTag")
                : ""
            }
            value={(cfg.operand as string) ?? ""}
            onChange={(e) => set({ operand: e.target.value })}
            className="bg-muted text-foreground"
          />
        </FieldBlock>
      )}
      {subject === "time_of_day" && (
        <FieldBlock label={t("config.timezoneLabel")}>
          <Select value={timezone} onValueChange={(v) => v && set({ timezone: v })}>
            <SelectTrigger className="w-full bg-muted text-foreground">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {listTimeZones(timezone).map((zone) => (
                <SelectItem key={zone} value={zone}>
                  {zone}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldBlock>
      )}
      {(subject === "contact_field" || subject === "message_content") && (
        <FieldBlock label={t("config.valueLabel")}>
          <Input
            value={(cfg.value as string) ?? ""}
            onChange={(e) => set({ value: e.target.value })}
            className="bg-muted text-foreground"
          />
        </FieldBlock>
      )}
    </>
  )
}

export function StepEditor({
  step,
  onChange,
}: {
  step: BuilderStep
  onChange: (s: BuilderStep) => void
}) {
  const t = useTranslations("Automations.builder")
  const cfg = step.step_config
  const set = (patch: Record<string, unknown>) =>
    onChange({ ...step, step_config: { ...cfg, ...patch } })

  switch (step.step_type) {
    case "send_message":
      return (
        <FieldBlock label={t("config.messageText")}>
          <Textarea
            value={(cfg.text as string) ?? ""}
            onChange={(e) => set({ text: e.target.value })}
            placeholder={t("config.placeholderMessageText")}
            className="min-h-24 bg-muted text-foreground"
          />
        </FieldBlock>
      )
    case "send_voice":
      return <SendVoiceEditor step={step} onChange={onChange} />
    case "send_buttons":
    case "send_list":
    case "send_catalog":
      // The whole step_config IS the interactive payload; the shared
      // builder edits it in place (and enforces Meta's limits + preview).
      // `wait_for_reply` rides on the step_config beside the payload. The
      // composer rebuilds the payload from scratch when switching between
      // buttons and list, so re-attach it on every change.
      return (
        <>
          <InteractiveBuilder
            value={asInteractive(cfg)}
            onChange={(payload) =>
              onChange({
                ...step,
                step_config: {
                  ...toStepConfig(payload),
                  ...(cfg.wait_for_reply ? { wait_for_reply: true } : {}),
                },
              })
            }
          />
          <label className="flex items-start gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={cfg.wait_for_reply === true}
              onChange={(e) => set({ wait_for_reply: e.target.checked })}
              className="mt-0.5 h-3.5 w-3.5 accent-primary"
            />
            <span>
              {t("config.waitForReply")}
              <span className="block text-muted-foreground">
                {t("config.waitForReplyHint")}
              </span>
            </span>
          </label>
        </>
      )
    case "send_template":
      return (
        <SendTemplateFields
          templateName={(cfg.template_name as string) ?? ""}
          language={(cfg.language as string) ?? ""}
          onChange={(patch) => set(patch)}
          t={t}
        />
      )
    case "add_tag":
    case "remove_tag":
      return (
        <FieldBlock label={t("config.tagLabel")}>
          <TagSelect
            value={(cfg.tag_id as string) ?? ""}
            onChange={(v) => set({ tag_id: v })}
            t={t}
          />
        </FieldBlock>
      )
    case "assign_conversation":
      return (
        <>
          <FieldBlock label={t("config.modeLabel")}>
            <select
              value={(cfg.mode as string) ?? "round_robin"}
              onChange={(e) => set({ mode: e.target.value })}
              className="w-full rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground"
            >
              <option value="round_robin">{t("config.modes.round_robin")}</option>
              <option value="specific">{t("config.modes.specific")}</option>
            </select>
          </FieldBlock>
          {cfg.mode === "specific" && (
            <FieldBlock label={t("config.agentLabel")}>
              <AgentSelect
                value={(cfg.agent_id as string) ?? ""}
                onChange={(v) => set({ agent_id: v })}
                t={t}
              />
            </FieldBlock>
          )}
        </>
      )
    case "update_contact_field":
      return (
        <>
          <FieldBlock label={t("config.fieldLabel")}>
            <ContactFieldSelect
              value={(cfg.field as string) ?? "name"}
              onChange={(v) => set({ field: v })}
              t={t}
            />
          </FieldBlock>
          <FieldBlock label={t("config.valueLabel")}>
            <Input
              value={(cfg.value as string) ?? ""}
              onChange={(e) => set({ value: e.target.value })}
              placeholder={t.raw("config.placeholderValue")}
              className="bg-muted text-foreground"
            />
          </FieldBlock>
        </>
      )
    case "create_deal":
      return (
        <>
          <DealPipelineFields
            pipelineId={(cfg.pipeline_id as string) ?? ""}
            stageId={(cfg.stage_id as string) ?? ""}
            onChange={(patch) => set(patch)}
            t={t}
          />
          <FieldBlock label={t("config.titleLabel")}>
            <Input
              value={(cfg.title as string) ?? ""}
              onChange={(e) => set({ title: e.target.value })}
              className="bg-muted text-foreground"
            />
          </FieldBlock>
          <FieldBlock label={t("config.valueLabel")}>
            <Input
              type="number"
              value={(cfg.value as number) ?? 0}
              onChange={(e) => set({ value: Number(e.target.value) })}
              className="bg-muted text-foreground"
            />
          </FieldBlock>
        </>
      )
    case "wait":
      return (
        <div className="grid grid-cols-2 gap-2">
          <FieldBlock label={t("config.amountLabel")}>
            <Input
              type="number"
              min={1}
              value={(cfg.amount as number) ?? 1}
              onChange={(e) => set({ amount: Math.max(1, Number(e.target.value)) })}
              className="bg-muted text-foreground"
            />
          </FieldBlock>
          <FieldBlock label={t("config.unitLabel")}>
            <select
              value={(cfg.unit as string) ?? "hours"}
              onChange={(e) => set({ unit: e.target.value })}
              className="w-full rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground"
            >
              <option value="minutes">{t("config.units.minutes")}</option>
              <option value="hours">{t("config.units.hours")}</option>
              <option value="days">{t("config.units.days")}</option>
            </select>
          </FieldBlock>
        </div>
      )
    case "condition":
      return <ConditionEditor step={step} onChange={onChange} />
    case "send_webhook":
      return (
        <>
          <FieldBlock label={t("config.urlLabel")}>
            <Input
              value={(cfg.url as string) ?? ""}
              onChange={(e) => set({ url: e.target.value })}
              className="bg-muted text-foreground"
            />
          </FieldBlock>
          <FieldBlock label={t("config.bodyTemplateLabel")}>
            <Textarea
              value={(cfg.body_template as string) ?? ""}
              onChange={(e) => set({ body_template: e.target.value })}
              className="min-h-20 bg-muted font-mono text-xs text-foreground"
            />
          </FieldBlock>
        </>
      )
    case "close_conversation":
      return (
        <p className="text-xs text-muted-foreground">
          {t("config.closeConversationHint", { defaultValue: "Sets the conversation status to \"closed\". No configuration needed." })}
        </p>
      )
    default:
      return null
  }
}

const VOICE_VARIABLES = [
  "{{contact.name}}",
  "{{contact.company}}",
  "{{deal.title}}",
  "{{deal.value}}",
  "{{deal.stage}}",
  "{{order.total}}",
  "{{vars.name}}",
]

function SendVoiceEditor({
  step,
  onChange,
}: {
  step: BuilderStep
  onChange: (s: BuilderStep) => void
}) {
  const t = useTranslations("Automations.builder")
  const { voiceConfig, voiceModels, voiceVoices, voiceLoaded } = useResources()
  const cfg = step.step_config
  const set = (patch: Record<string, unknown>) =>
    onChange({ ...step, step_config: { ...cfg, ...patch } })

  const text = (cfg.text as string) ?? ""
  const trimmedLen = text.trim().length
  const voiceId = (cfg.voice_id as string) ?? ""
  const modelId = (cfg.model_id as string) ?? ""
  const fallbackToText = cfg.fallback_to_text !== false

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [previewing, setPreviewing] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const previewUrlRef = useRef<string | null>(null)

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current)
        previewUrlRef.current = null
      }
    }
  }, [])

  function insertVar(token: string) {
    const el = textareaRef.current
    if (!el) {
      set({ text: text ? `${text} ${token}` : token })
      return
    }
    const start = el.selectionStart ?? text.length
    const end = el.selectionEnd ?? text.length
    const next = text.slice(0, start) + token + text.slice(end)
    set({ text: next })
    requestAnimationFrame(() => {
      el.focus()
      const caret = start + token.length
      el.setSelectionRange(caret, caret)
    })
  }

  async function handlePreview() {
    const sample = text.trim().slice(0, 300)
    if (!sample) return
    setPreviewing(true)
    try {
      const res = await fetch("/api/ai/voice/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: sample,
          ...(voiceId ? { voice_id: voiceId } : {}),
          ...(modelId ? { model_id: modelId } : {}),
        }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        toast.error(body?.error ?? "Failed to preview voice note")
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
      previewUrlRef.current = url
      setPreviewUrl(url)
    } catch {
      toast.error("Failed to preview voice note")
    } finally {
      setPreviewing(false)
    }
  }

  const hasKey = Boolean(voiceConfig?.has_key)

  return (
    <div className="space-y-3">
      <div>
        <div className="mb-1 flex items-center justify-between">
          <label className="text-xs font-medium text-muted-foreground">
            {t.has?.("config.voiceScript") ? t("config.voiceScript") : "Voice script"}
          </label>
          <span
            className={cn(
              "text-[10px]",
              trimmedLen > 1500 ? "text-red-400" : "text-muted-foreground",
            )}
          >
            {trimmedLen}/1500
          </span>
        </div>
        <Textarea
          ref={textareaRef}
          value={text}
          onChange={(e) => set({ text: e.target.value })}
          placeholder="Hi {{contact.name}}, thanks for your order!"
          className="min-h-24 bg-muted text-foreground"
        />
        <div className="mt-1.5 flex flex-wrap gap-1">
          {VOICE_VARIABLES.map((token) => (
            <button
              key={token}
              type="button"
              onClick={() => insertVar(token)}
              className="rounded border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              {token}
            </button>
          ))}
        </div>
      </div>

      {voiceLoaded && !hasKey && (
        <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-300">
          {t.has?.("config.voiceNotConfigured")
            ? t("config.voiceNotConfigured")
            : "ElevenLabs voice is not configured in Settings yet."}
        </p>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <FieldBlock label={t.has?.("config.voiceLabel") ? t("config.voiceLabel") : "Voice"}>
          <select
            value={voiceId}
            onChange={(e) => set({ voice_id: e.target.value || undefined })}
            className={SELECT_CLASS}
          >
            <option value="">
              {t.has?.("config.voiceDefault") ? t("config.voiceDefault") : "Workspace default"}
            </option>
            {voiceVoices.map((v) => (
              <option key={v.voice_id} value={v.voice_id}>
                {v.name}
              </option>
            ))}
            {voiceId && !voiceVoices.some((v) => v.voice_id === voiceId) && (
              <option value={voiceId}>{voiceId}</option>
            )}
          </select>
        </FieldBlock>

        <FieldBlock label={t.has?.("config.modelLabel") ? t("config.modelLabel") : "Model"}>
          <select
            value={modelId}
            onChange={(e) => set({ model_id: e.target.value || undefined })}
            className={SELECT_CLASS}
          >
            <option value="">
              {t.has?.("config.voiceDefault") ? t("config.voiceDefault") : "Workspace default"}
            </option>
            {voiceModels.map((m) => (
              <option key={m.model_id} value={m.model_id}>
                {m.name}
              </option>
            ))}
            {modelId && !voiceModels.some((m) => m.model_id === modelId) && (
              <option value={modelId}>{modelId}</option>
            )}
          </select>
        </FieldBlock>
      </div>

      <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/40 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <AudioLines className="h-3.5 w-3.5 text-violet-400" />
            {t.has?.("config.voicePreview") ? t("config.voicePreview") : "Audio preview"}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handlePreview()}
            disabled={previewing || trimmedLen === 0 || (voiceLoaded && !hasKey)}
          >
            {previewing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {t.has?.("config.previewButton") ? t("config.previewButton") : "Preview"}
          </Button>
        </div>
        {previewUrl && <audio controls src={previewUrl} className="h-8 w-full" />}
      </div>

      <label className="flex items-start gap-2 text-xs text-foreground">
        <input
          type="checkbox"
          checked={fallbackToText}
          onChange={(e) => set({ fallback_to_text: e.target.checked })}
          className="mt-0.5 h-3.5 w-3.5 accent-primary"
        />
        <span>
          {t.has?.("config.voiceFallback")
            ? t("config.voiceFallback")
            : "Fall back to text message if voice synthesis fails"}
        </span>
      </label>
    </div>
  )
}
