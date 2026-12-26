import { beforeEach, expect, it, vi } from 'vitest'
import { createProgressDb } from './_progressDb'
import { getAdapter } from '@/lib/exam-secrets/registry'

/** Ista predaja nakon ispravka ključa vraća spremljeni rezultat (ADR-001, odjeljak 5). */
let db
const seen = new Set()
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) }, ...db.client('u1') }) }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.admin }))
vi.mock('@/lib/billing/subscriptions', () => ({ getUserTier: async () => 'pro', loadUserTier: async () => 'pro' }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async (user, route) => { seen.add(`${user}|${route}`); return { limited: false, retryAfterSec: 0 } },
  consumeRateLimitSlots: async () => ({ ok: true, retryAfterSec: 0 }),
}))
beforeEach(() => { vi.resetModules(); seen.clear(); db = createProgressDb({ rateLimits: () => seen }) })

async function submit(subject, examKey, answers, attemptId = 'ista-predaja-1') {
  const { POST } = await import('@/app/api/sim/[subject]/grade/route')
  const res = await POST(new Request('http://localhost', { method: 'POST', body: JSON.stringify({ examKey, answers, examMode: true, attemptId }) }), { params: { subject } })
  expect(res.status).toBe(200)
  return res.json()
}

it.each([['eng', '2024_ljeto'], ['soc', '2024_ljeto'], ['hrv', '2024_ljeto']])('%s', async (subject, key) => {
  const secrets = await getAdapter(subject).loadSecrets(key)
  const letters = Object.entries(secrets).filter(([, { sol }]) => typeof sol?.cl === 'string')
  expect(letters.length).toBeGreaterThan(5)
  const answers = Object.fromEntries(letters.map(([id, { sol }]) => [id, sol.cl]))
  const first = await submit(subject, key, answers)
  const [row] = db.table
  expect(row.question_results).toEqual(first.scores)

  // Zapis je nastao po starom ključu: drukčiji zbroj i ishod jednog zadatka.
  const [id] = letters[0]
  Object.assign(row, { pct: 41, correct: first.cor - 1, grade: '2', question_results: { ...first.scores, [id]: false } })
  vi.resetModules()
  const { savedTotals } = getAdapter(subject)
  const again = await submit(subject, key, answers)
  expect(again).not.toHaveProperty('repeated')
  expect(again).toMatchObject({ pct: 41, cor: first.cor - 1, total: first.total })
  expect(again.scores[id]).toBe(false)
  expect(again.xpGain).toBe(savedTotals({ pct: 41, correct: first.cor - 1, total: first.total }, { key }).xpGain)
  expect(again.xpGain).not.toBe(first.xpGain)
  expect(db.table).toHaveLength(1)

  // Novi pokušaj je vježba po sadašnjem ključu.
  vi.resetModules()
  expect(await submit(subject, key, answers, 'druga-predaja-1')).toMatchObject({ repeated: true, cor: first.cor })
})
