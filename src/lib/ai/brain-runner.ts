import { generateReply } from './generate'
import type { AiConfig, AiEffort, AiUsage, ChatMessage } from './types'
import {
  executeBrainReadTool,
  parseBrainToolCalls,
  parseProposedActions,
  stripBrainProtocolTags,
  type BrainToolContext,
  type ParsedProposedAction,
  type ToolTraceEvent,
} from './brain-tools'

const MAX_TOOL_ROUNDS = 2

export interface BrainTurnResult {
  reply: string
  handoff: boolean
  usage: AiUsage | null
  toolEvents: ToolTraceEvent[]
  proposedActions: ParsedProposedAction[]
}

function addUsage(acc: AiUsage | null, next: AiUsage | null): AiUsage | null {
  if (!next) return acc
  if (!acc) return { ...next }
  return {
    promptTokens: acc.promptTokens + next.promptTokens,
    completionTokens: acc.completionTokens + next.completionTokens,
    totalTokens: acc.totalTokens + next.totalTokens,
  }
}

/**
 * Run a Workspace Brain turn with bounded multi-round read-tool execution
 * and structured write-action extraction (approval required before execution).
 */
export async function runBrainTurn(args: {
  config: AiConfig
  systemPrompt: string
  messages: ChatMessage[]
  effort: AiEffort
  toolContext: BrainToolContext
}): Promise<BrainTurnResult> {
  const { config, systemPrompt, effort, toolContext } = args
  let workingMessages: ChatMessage[] = [...args.messages]

  let totalUsage: AiUsage | null = null
  const toolEvents: ToolTraceEvent[] = []
  let finalRawText = ''
  let finalHandoff = false

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const res = await generateReply({
      config,
      systemPrompt,
      messages: workingMessages,
      effort,
    })
    totalUsage = addUsage(totalUsage, res.usage)
    finalRawText = res.text
    finalHandoff = res.handoff

    if (round === MAX_TOOL_ROUNDS) break

    const calls = parseBrainToolCalls(res.text)
    if (calls.length === 0) break

    const executedResults: { tool: string; data: unknown }[] = []
    for (const call of calls) {
      try {
        const outcome = await executeBrainReadTool(toolContext, call)
        toolEvents.push(outcome.trace)
        executedResults.push({ tool: call.tool, data: outcome.data })
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Tool execution error'
        toolEvents.push({ tool: call.tool, summary: `${call.tool} failed: ${msg}` })
        executedResults.push({ tool: call.tool, data: { error: msg } })
      }
    }

    workingMessages = [
      ...workingMessages,
      { role: 'assistant', content: res.text },
      {
        role: 'user',
        content: `<tool_results>\n${JSON.stringify(executedResults)}\n</tool_results>\nUse these results to answer the user's request clearly. If an action was requested, include <propose_action>...</propose_action>.`,
      },
    ]
  }

  const proposedActions = parseProposedActions(finalRawText)
  const cleanReply = stripBrainProtocolTags(finalRawText)

  return {
    reply: cleanReply,
    handoff: finalHandoff,
    usage: totalUsage,
    toolEvents,
    proposedActions,
  }
}
