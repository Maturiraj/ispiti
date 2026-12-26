import { expect, it, vi } from 'vitest'
import { POST } from '@/app/api/ai-simulator/route'

const state = vi.hoisted(() => ({ tier: null, generate: vi.fn(async () => ({ content: [] })) }))
vi.mock('@anthropic-ai/sdk', () => ({ default: class { messages = { create: state.generate } } }))
vi.mock('next/headers', () => ({ cookies: async () => ({}) }))
function client() {
  return { auth: { getUser: async () => ({ data: { user: state.tier ? { id: 'test' } : null } }) } }
}
vi.mock('@supabase/ssr', () => ({ createServerClient: () => client() }))
vi.mock('@/lib/supabase/server', () => ({ createClient: () => client() }))
vi.mock('@/lib/billing/subscriptions', () => ({ getUserTier: async () => state.tier, loadUserTier: async () => state.tier }))
vi.mock('@/lib/analytics/paywallEvents', () => ({ trackPaywallEventServer: async () => {}, PAYWALL_EVENTS: {} }))
vi.mock('@/lib/config/featureFlags', () => ({ isAiEndpointsEnabled: () => true }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: async () => ({ limited: false }) }))
vi.mock('@/lib/ai-usage/ledger', () => ({ reserveUsage: async () => ({}), completeUsage: async () => {} }))

it.each([[null,401],['free',403],['starter',403],['pro',200]])('AI simulator %s → %i', async (tier,status) => {
  state.tier = tier
  state.generate.mockClear()
  const response = await POST(new Request('http://localhost', {
    method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'Test' }] }),
  }))
  expect(response.status).toBe(status)
  expect(state.generate).toHaveBeenCalledTimes(status === 200 ? 1 : 0)
})
