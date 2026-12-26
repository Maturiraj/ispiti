import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createProgressDb } from './_progressDb'
import { AWARDED, AWARDED_NOTE } from '@/lib/exam-secrets/awarded'
import { getAdapter } from '@/lib/exam-secrets/registry'

let db
let tier
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) }, ...db.client('u1') }) }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.admin }))
vi.mock('@/lib/billing/subscriptions', () => ({ getUserTier: async () => tier, loadUserTier: async () => tier }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ limited: false, retryAfterSec: 0 }),
  consumeRateLimitSlots: async () => ({ ok: true, retryAfterSec: 0 }),
}))
beforeEach(() => { vi.resetModules(); db = createProgressDb(); tier = 'free' })

async function submit(subject, examKey, answers) {
  const { POST } = await import('@/app/api/sim/[subject]/grade/route')
  const res = await POST(new Request('http://localhost', { method: 'POST',
    body: JSON.stringify({ examKey, answers, examMode: true, attemptId: 'bod-svima-01' }) }), { params: { subject } })
  expect(res.status).toBe(200)
  return res.json()
}

const list = Object.entries(AWARDED).flatMap(([subject, exams]) =>
  Object.entries(exams).map(([key, ids]) => [subject, key, ids]))

describe.each(list)('%s %s', (subject, key, ids) => {
  it('prazan ispit dobiva točno priznate bodove, uz napomenu', async () => {
    const body = await submit(subject, key, {})
    // Zadatak koji simulator ne ocjenjuje automatski (upisani odgovor u matematici) dobiva samo napomenu.
    const graded = ids.filter(id => body.scores[id] !== null)
    expect(graded).toHaveLength(key === '2025_ljeto_B' ? 0 : ids.length)
    expect(Object.keys(body.scores).filter(id => body.scores[id] === true).sort()).toEqual([...graded].sort())
    expect(body.cor).toBe(graded.length)
    for (const id of ids) expect(body.officialAnswers[id]).toContain(AWARDED_NOTE)
    // Zapis čuva ono što je učenik doista odgovorio.
    expect(db.table[0]).toMatchObject({ answers: {}, correct: graded.length, verified: true })
  })

  it('pogrešan odgovor na priznati zadatak nosi bod, a ostali se boduju kao i prije', async () => {
    const adapter = getAdapter(subject)
    const { qs, meta } = await adapter.loadPublic(key)
    const secrets = await adapter.loadSecrets(key)
    const answers = Object.fromEntries(qs.map(q => [q.id, 'A']))
    const plain = await adapter.score(qs, secrets, answers, meta)
    const body = await submit(subject, key, answers)
    const changed = Object.keys(body.scores).filter(id => body.scores[id] !== plain.scores[id])
    expect(ids).toEqual(expect.arrayContaining(changed))
    expect(body.cor).toBe(plain.cor + changed.length)
  })
})

it('plaćeni plan napomenu vidi i u razradi, a ispit bez odluke je nema', async () => {
  tier = 'pro'
  const body = await submit('hrv', '2015_ljeto_A', {})
  expect(body.details['35'].exp.startsWith(AWARDED_NOTE)).toBe(true)
  db = createProgressDb()
  expect(JSON.stringify(await submit('hrv', '2016_ljeto_A', {}))).not.toContain(AWARDED_NOTE)
})
