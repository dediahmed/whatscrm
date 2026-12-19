import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { resolveTimeZone, zonedDayKey, zonedDayStart, zonedLastNDayKeys } from '@/lib/ai/usage-days'
import { fetchPagesUpTo } from '@/lib/supabase/paged-query'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

// Rows are aggregated in-process over a bounded window. An active
// account writes a handful of rows per conversation, so 30 days sits
// comfortably under this cap; we surface `truncated` when it doesn't so
// the UI can say "showing a partial window" rather than under-reporting
// silently.
const MAX_ROWS = 10_000
const DEFAULT_WINDOW_DAYS = 30

interface UsageRow {
  created_at: string
  mode: 'auto_reply' | 'draft'
  provider: string
  model: string
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
}

interface VoiceUsageRow {
  created_at: string
  source: string
  model: string
  characters: number
  audio_seconds: number
  latency_ms: number
  status: 'ok' | 'failed' | 'fallback'
}

/**
 * GET /api/ai/usage?days=30&tz=Europe/Vilnius  (admin+)
 *
 * Token-spend summary for the account's BYO key over the last `days`
 * (1–90, default 30): totals, per-mode + per-model breakdowns, and a
 * zero-filled daily series for charting. Admin-only, mirroring the
 * `ai_usage_log` SELECT policy — spend is billing-class.
 */
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')

    const url = new URL(request.url)
    const rawDays = Number(url.searchParams.get('days'))
    // Guard `>= 1`, not just `isFinite`: a missing/blank param is
    // Number(null)/Number('') === 0, which is finite — without the lower
    // bound the default would never apply and the window would collapse
    // to a single day.
    const days =
      Number.isFinite(rawDays) && rawDays >= 1
        ? Math.min(90, Math.floor(rawDays))
        : DEFAULT_WINDOW_DAYS

    const timeZone = resolveTimeZone(url.searchParams.get('tz'))
    const dayKeys = zonedLastNDayKeys(days, timeZone)
    const since = zonedDayStart(dayKeys[0], timeZone)

    let all: UsageRow[]
    try {
      all = await fetchPagesUpTo<UsageRow>(
        (from, to) =>
          supabase
            .from('ai_usage_log')
            .select(
              'created_at, mode, provider, model, prompt_tokens, completion_tokens, total_tokens',
            )
            .eq('account_id', accountId)
            .gte('created_at', since.toISOString())
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .range(from, to),
        MAX_ROWS + 1,
      )
    } catch (error) {
      console.error('[ai/usage GET] fetch error:', error)
      return NextResponse.json(
        { error: t('ai.loadUsageFailed') },
        { status: 500 },
      )
    }

    const truncated = all.length > MAX_ROWS
    const rows = truncated ? all.slice(0, MAX_ROWS) : all

    // Totals.
    let promptTokens = 0
    let completionTokens = 0
    let totalTokens = 0

    // Per-mode + per-model tallies.
    const byMode = {
      auto_reply: { calls: 0, tokens: 0 },
      draft: { calls: 0, tokens: 0 },
    }
    const modelMap = new Map<
      string,
      { model: string; provider: string; calls: number; tokens: number }
    >()

    // Zero-filled daily buckets so the chart shows quiet days as gaps,
    // not missing points. Oldest → newest, in the caller's time zone.
    const daily = new Map<string, { date: string; tokens: number; calls: number }>()
    for (const key of dayKeys) {
      daily.set(key, { date: key, tokens: 0, calls: 0 })
    }

    for (const r of rows) {
      promptTokens += r.prompt_tokens
      completionTokens += r.completion_tokens
      totalTokens += r.total_tokens

      // `mode` is DB-CHECK-constrained to these two values.
      byMode[r.mode].calls += 1
      byMode[r.mode].tokens += r.total_tokens

      const mk = `${r.provider}:${r.model}`
      const m =
        modelMap.get(mk) ??
        { model: r.model, provider: r.provider, calls: 0, tokens: 0 }
      m.calls += 1
      m.tokens += r.total_tokens
      modelMap.set(mk, m)

      const bucket = daily.get(zonedDayKey(r.created_at, timeZone))
      if (bucket) {
        bucket.tokens += r.total_tokens
        bucket.calls += 1
      }
    }

    const byModel = [...modelMap.values()].sort((a, b) => b.tokens - a.tokens)

    // Voice usage aggregation (ElevenLabs TTS + Scribe STT).
    let voiceAll: VoiceUsageRow[] = []
    try {
      voiceAll = await fetchPagesUpTo<VoiceUsageRow>(
        (from, to) =>
          supabase
            .from('ai_voice_usage_log')
            .select(
              'created_at, source, model, characters, audio_seconds, latency_ms, status',
            )
            .eq('account_id', accountId)
            .gte('created_at', since.toISOString())
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .range(from, to),
        MAX_ROWS + 1,
      )
    } catch (voiceErr) {
      console.warn('[ai/usage GET] voice log fetch warning:', voiceErr)
      voiceAll = []
    }

    const voiceTruncated = voiceAll.length > MAX_ROWS
    const voiceRows = voiceTruncated ? voiceAll.slice(0, MAX_ROWS) : voiceAll

    let voiceCharacters = 0
    let voiceSttSeconds = 0
    let voiceErrors = 0
    let voiceFallbacks = 0
    let voiceLatencySum = 0

    const voiceSourceMap = new Map<
      string,
      { source: string; calls: number; characters: number; stt_seconds: number }
    >()
    const voiceModelMap = new Map<
      string,
      { model: string; calls: number; characters: number; stt_seconds: number }
    >()
    const voiceDaily = new Map<
      string,
      { date: string; characters: number; calls: number; stt_seconds: number }
    >()
    for (const key of dayKeys) {
      voiceDaily.set(key, { date: key, characters: 0, calls: 0, stt_seconds: 0 })
    }

    for (const vr of voiceRows) {
      const chars = Number(vr.characters) || 0
      const secs = Number(vr.audio_seconds) || 0
      const lat = Number(vr.latency_ms) || 0

      voiceCharacters += chars
      voiceSttSeconds += secs
      voiceLatencySum += lat
      if (vr.status === 'failed') voiceErrors += 1
      if (vr.status === 'fallback') voiceFallbacks += 1

      const src = vr.source || 'unknown'
      const sEntry = voiceSourceMap.get(src) ?? {
        source: src,
        calls: 0,
        characters: 0,
        stt_seconds: 0,
      }
      sEntry.calls += 1
      sEntry.characters += chars
      sEntry.stt_seconds = Number((sEntry.stt_seconds + secs).toFixed(2))
      voiceSourceMap.set(src, sEntry)

      const mdl = vr.model || 'unknown'
      const mEntry = voiceModelMap.get(mdl) ?? {
        model: mdl,
        calls: 0,
        characters: 0,
        stt_seconds: 0,
      }
      mEntry.calls += 1
      mEntry.characters += chars
      mEntry.stt_seconds = Number((mEntry.stt_seconds + secs).toFixed(2))
      voiceModelMap.set(mdl, mEntry)

      const vBucket = voiceDaily.get(zonedDayKey(vr.created_at, timeZone))
      if (vBucket) {
        vBucket.characters += chars
        vBucket.calls += 1
        vBucket.stt_seconds = Number((vBucket.stt_seconds + secs).toFixed(2))
      }
    }

    return NextResponse.json({
      window_days: days,
      time_zone: timeZone,
      truncated,
      totals: {
        calls: rows.length,
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: totalTokens,
      },
      by_mode: byMode,
      by_model: byModel,
      daily: [...daily.values()],
      voice: {
        truncated: voiceTruncated,
        totals: {
          calls: voiceRows.length,
          characters: voiceCharacters,
          stt_seconds: Number(voiceSttSeconds.toFixed(2)),
          errors: voiceErrors,
          fallbacks: voiceFallbacks,
          avg_latency_ms:
            voiceRows.length > 0 ? Math.round(voiceLatencySum / voiceRows.length) : 0,
        },
        by_source: [...voiceSourceMap.values()].sort(
          (a, b) => b.calls - a.calls || b.characters - a.characters,
        ),
        by_model: [...voiceModelMap.values()].sort(
          (a, b) => b.calls - a.calls || b.characters - a.characters,
        ),
        daily: [...voiceDaily.values()],
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
