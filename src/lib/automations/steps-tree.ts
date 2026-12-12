import { supabaseAdmin } from '@/lib/supabase/admin'

// ------------------------------------------------------------
// Builder payload → flat rows for automation_steps.
// Root steps arrive in order. A Condition step carries its children
// under `branches: { yes: [...], no: [...] }`. We walk the tree and
// assign stable UUIDs so parent_step_id references resolve in a
// single INSERT.
// ------------------------------------------------------------

export interface BuilderStepInput {
  id?: string
  step_type: string
  step_config: Record<string, unknown>
  branches?: { yes?: BuilderStepInput[]; no?: BuilderStepInput[] }
  // Legacy flat form (from template seeds):
  branch?: 'yes' | 'no' | null
  parent_index?: number | null
}

interface InsertRow {
  id: string
  automation_id: string
  parent_step_id: string | null
  branch: 'yes' | 'no' | null
  step_type: string
  step_config: Record<string, unknown>
  position: number
}

const uid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36)

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const MAX_AUTOMATION_STEPS = 100
export const MAX_STEP_DEPTH = 10

export async function replaceSteps(
  automationId: string,
  input: BuilderStepInput[],
): Promise<string | null> {
  const admin = supabaseAdmin()
  const { data: existing, error: loadErr } = await admin
    .from('automation_steps')
    .select('id')
    .eq('automation_id', automationId)
  if (loadErr) return loadErr.message
  const existingIds = new Set(((existing ?? []) as { id: string }[]).map((r) => r.id))

  const rows = flattenSteps(automationId, input ?? [], existingIds)
  const kept = rows.filter((r) => existingIds.has(r.id))
  const added = rows.filter((r) => !existingIds.has(r.id))

  if (added.length > 0) {
    const { error } = await admin.from('automation_steps').insert(added)
    if (error) return error.message
  }
  if (kept.length > 0) {
    const { error } = await admin
      .from('automation_steps')
      .upsert(kept, { onConflict: 'id' })
    if (error) return error.message
  }

  const keptIds = new Set(rows.map((r) => r.id))
  const removedIds = [...existingIds].filter((id) => !keptIds.has(id))
  if (removedIds.length > 0) {
    const { error } = await admin
      .from('automation_steps')
      .delete()
      .eq('automation_id', automationId)
      .in('id', removedIds)
    if (error) return error.message
  }
  return null
}

export async function insertSteps(
  automationId: string,
  input: BuilderStepInput[],
): Promise<string | null> {
  if (!input || input.length === 0) return null
  const rows = flattenSteps(automationId, input)
  if (rows.length === 0) return null
  const { error } = await supabaseAdmin().from('automation_steps').insert(rows)
  return error?.message ?? null
}

export function flattenSteps(
  automationId: string,
  input: BuilderStepInput[],
  allowedExistingIds?: Set<string>,
): InsertRow[] {
  if (!Array.isArray(input) || input.length > MAX_AUTOMATION_STEPS) {
    throw new Error(`Too many automation steps (max ${MAX_AUTOMATION_STEPS})`)
  }
  const looksFlat = input.some(
    (s) => s.branch !== undefined || s.parent_index !== undefined,
  )
  const tree = looksFlat ? seedsToTree(input) : input

  const rows: InsertRow[] = []
  const usedIds = new Set<string>()
  function walk(
    steps: BuilderStepInput[],
    parentId: string | null,
    branch: 'yes' | 'no' | null,
    depth: number,
  ) {
    if (depth > MAX_STEP_DEPTH) {
      throw new Error(`Condition nesting exceeds max depth (${MAX_STEP_DEPTH})`)
    }
    steps.forEach((s, idx) => {
      if (rows.length >= MAX_AUTOMATION_STEPS) {
        throw new Error(`Too many automation steps (max ${MAX_AUTOMATION_STEPS})`)
      }
      const canKeepId =
        typeof s.id === 'string' &&
        UUID_PATTERN.test(s.id) &&
        !usedIds.has(s.id) &&
        (!allowedExistingIds || allowedExistingIds.has(s.id))
      const id = canKeepId ? s.id! : uid()
      usedIds.add(id)
      rows.push({
        id,
        automation_id: automationId,
        parent_step_id: parentId,
        branch,
        step_type: s.step_type,
        step_config: s.step_config ?? {},
        position: idx,
      })
      if (s.step_type === 'condition' && s.branches) {
        if (s.branches.yes) walk(s.branches.yes, id, 'yes', depth + 1)
        if (s.branches.no) walk(s.branches.no, id, 'no', depth + 1)
      }
    })
  }
  walk(tree, null, null, 0)
  return rows
}

function seedsToTree(seeds: BuilderStepInput[]): BuilderStepInput[] {
  const nodes: BuilderStepInput[] = seeds.map((s) => ({
    ...s,
    branches: { yes: [], no: [] },
  }))
  const roots: BuilderStepInput[] = []
  const parentOf = new Map<number, number>()
  nodes.forEach((n, i) => {
    const seed = seeds[i]
    if (seed.parent_index == null) {
      roots.push(n)
    } else {
      const parentIdx = seed.parent_index
      if (
        typeof parentIdx !== 'number' ||
        !Number.isInteger(parentIdx) ||
        parentIdx < 0 ||
        parentIdx >= nodes.length ||
        parentIdx === i
      ) {
        throw new Error(`Invalid step parent_index at index ${i}`)
      }
      // Reject cycles by walking ancestor chain.
      let cursor: number | undefined = parentIdx
      const seen = new Set<number>([i])
      while (cursor !== undefined) {
        if (seen.has(cursor)) {
          throw new Error(`Cycle detected in step tree at index ${i}`)
        }
        seen.add(cursor)
        cursor = parentOf.get(cursor)
      }
      parentOf.set(i, parentIdx)

      const bucket = seed.branch ?? 'yes'
      if (bucket !== 'yes' && bucket !== 'no') {
        throw new Error(`Invalid step branch at index ${i}`)
      }
      const parent = nodes[parentIdx]
      parent.branches = parent.branches ?? { yes: [], no: [] }
      ;(parent.branches[bucket] ??= []).push(n)
    }
  })
  return roots
}

/**
 * Load the steps for an automation and rebuild the nested tree shape
 * the builder UI expects. One query, O(n) assembly.
 */
export interface BuilderStepNode extends BuilderStepInput {
  id: string
  branches: { yes: BuilderStepNode[]; no: BuilderStepNode[] }
}

interface DbStep {
  id: string
  parent_step_id: string | null
  branch: 'yes' | 'no' | null
  step_type: string
  step_config: Record<string, unknown>
  position: number
}

export async function loadStepsTree(automationId: string): Promise<BuilderStepNode[]> {
  const { data, error } = await supabaseAdmin()
    .from('automation_steps')
    .select('*')
    .eq('automation_id', automationId)
    .order('position', { ascending: true })

  if (error) throw new Error(error.message)
  const rows = (data ?? []) as DbStep[]

  const byId = new Map<string, BuilderStepNode>()
  for (const row of rows) {
    byId.set(row.id, {
      id: row.id,
      step_type: row.step_type,
      step_config: row.step_config ?? {},
      branches: { yes: [], no: [] },
    })
  }

  const roots: BuilderStepNode[] = []
  for (const row of rows) {
    const node = byId.get(row.id)!
    if (row.parent_step_id) {
      const parent = byId.get(row.parent_step_id)
      if (parent) {
        const bucket = (row.branch ?? 'yes') as 'yes' | 'no'
        parent.branches[bucket].push(node)
      }
    } else {
      roots.push(node)
    }
  }
  return roots
}
