import 'server-only'
import Anthropic from '@anthropic-ai/sdk'
import { completeUsage, markUsageUncertain, releaseUsage, reserveUsage } from '@/lib/ai-usage/ledger'

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
const MODEL = 'claude-sonnet-4-6'

/** Razmak između dvaju AI zahtjeva istog učenika u simulatorima. */
export const AI_RATE_LIMIT_MS = 10_000

/** Jedan AI poziv simulatora, uz rezervaciju i obračun potrošnje. Greške prosljeđuje pozivatelju. */
export async function askSimulatorAi({ userId, tier, messages, maxTokens }) {
  const { requestId } = await reserveUsage({
    userId, feature: 'ai-simulator', tier, model: MODEL,
    estimatedInputTokens: new TextEncoder().encode(JSON.stringify(messages)).length + 2048,
    maxOutputTokens: maxTokens,
  })
  try {
    const response = await anthropic.messages.create({ model: MODEL, max_tokens: maxTokens, messages })
    await completeUsage({ requestId, model: MODEL, usage: response.usage })
    return response
  } catch (error) {
    if ([400, 401, 403, 429].includes(error?.status)) await releaseUsage({ requestId }).catch(() => {})
    else await markUsageUncertain({ requestId }).catch(() => {})
    throw error
  }
}
