import type { AutomationLogStepResult } from '@/types'
import { supabaseAdmin } from '@/lib/supabase/admin'

export async function appendResults(
  logId: string | null,
  newItems: AutomationLogStepResult[],
  status: 'success' | 'partial' | 'failed' | null,
  errorMessage: string | null,
) {
  if (!logId) return
  const db = supabaseAdmin()
  const { data: existing } = await db
    .from('automation_logs')
    .select('steps_executed, status')
    .eq('id', logId)
    .single()
  const merged = [
    ...((existing?.steps_executed as AutomationLogStepResult[] | undefined) ?? []),
    ...newItems,
  ]
  const update: Record<string, unknown> = { steps_executed: merged }
  // Only overwrite status on the outermost scope — nested branches pass null.
  if (status !== null) {
    update.status = status
  }
  if (errorMessage) update.error_message = errorMessage
  await db.from('automation_logs').update(update).eq('id', logId)
}

export async function finalizeLog(
  logId: string | null,
  status: 'success' | 'partial' | 'failed',
  errorMessage: string | null,
) {
  if (!logId) return
  await supabaseAdmin()
    .from('automation_logs')
    .update({ status, error_message: errorMessage })
    .eq('id', logId)
}

/** Status-only update, for when error_message must be left as it is. */
export async function setLogStatus(
  logId: string | null,
  status: 'success' | 'partial' | 'failed',
) {
  if (!logId) return
  await supabaseAdmin().from('automation_logs').update({ status }).eq('id', logId)
}

/** Explain why a parked run ended without touching its status. */
export async function setLogError(logId: string | null, errorMessage: string) {
  if (!logId) return
  await supabaseAdmin()
    .from('automation_logs')
    .update({ error_message: errorMessage })
    .eq('id', logId)
}

export async function markPending(id: string, status: 'done' | 'failed' | 'expired') {
  await supabaseAdmin()
    .from('automation_pending_executions')
    .update({ status })
    .eq('id', id)
}
