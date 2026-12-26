import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Uvezeni predmet (scripts/qa/UVOZ-ISPITA.md) nad izmišljenim zadacima: javni dio je u
// aplikaciji, a tajni se čita iz mape zadane varijablom ISPITNA_BAZA_TAJNO.
const mocks = vi.hoisted(() => ({ tier: 'standard', rows: [] }))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: `u-${mocks.tier}` } } }) },
    from: () => {
      const filters = {}
      const query = {
        select: () => query,
        eq: (column, value) => { filters[column] = value; return query },
        maybeSingle: async () => ({ data: mocks.rows.find(row => Object.entries(filters).every(([column, value]) => row[column] === value)) ?? null, error: null }),
        insert: async () => ({ error: { message: 'potvrđeni zapis upisuje samo poslužitelj' } }),
      }
      return query
    },
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: () => ({ // `grade` je u bazi tekst.
  insert: async row => { mocks.rows.push({ ...row, grade: String(row.grade) }); return { error: null } } }) }),
}))
vi.mock('@/lib/billing/subscriptions', () => ({ getUserTier: async () => mocks.tier }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ limited: false }),
  consumeRateLimitSlots: async () => ({ ok: true, retryAfterSec: 0 }),
}))

const KEY = '2099_ljeto'
const javni = {
  key: KEY, revision: 'sha256:uzorak', contentVersion: '1',
  meta: { subject: 'kem', key: KEY, label: '1. rok 2099.', level: null, durationSec: 600, questionCount: 2, maxPoints: 5 },
  qs: [
    { id: '1', type: 'mc', prompt: 'Izmišljeno?', topic: 'Uzorak', points: 1, options: [{ id: 'A', text: 'da' }, { id: 'B', text: 'ne' }] },
    { id: '2', type: 'essay', prompt: 'Opiši.', topic: 'Uzorak', points: 4 },
  ],
}
const tajni = {
  1: { type: 'mc', topic: 'Uzorak', points: 1, answer: { kind: 'choice', correct: ['B'], source: 'official', interno: 'TAJNO' }, explanation: { text: 'Zato što ne.', source: 'maturiraj' } },
  2: { type: 'essay', topic: 'Uzorak', points: 4, answer: { kind: 'rubric', source: 'official', rubric: [{ id: '1', text: 'Kriterij', points: 4 }] } },
}

describe('rute za uvezeni ispit', () => {
  let mapa
  beforeEach(() => {
    vi.resetModules()
    mocks.tier = 'standard'
    mocks.rows = []
    mapa = mkdtempSync(path.join(tmpdir(), 'uvezeni-'))
    for (const [datoteka, data] of [[`content/kem/exams/${KEY}.json`, javni], [`tajno/kem/${KEY}.json`, tajni]]) {
      mkdirSync(path.dirname(path.join(mapa, datoteka)), { recursive: true })
      writeFileSync(path.join(mapa, datoteka), JSON.stringify(data))
    }
    vi.spyOn(process, 'cwd').mockReturnValue(mapa)
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('ISPITNA_BAZA_TAJNO', path.join(mapa, 'tajno'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    rmSync(mapa, { recursive: true, force: true })
  })

  async function dohvati(mode = 'exam') {
    const { GET } = await import('@/app/api/sim/[subject]/exam/[examKey]/route')
    return GET(new Request(`http://localhost/x?mode=${mode}`), { params: Promise.resolve({ subject: 'kem', examKey: KEY }) })
  }
  async function predaj(answers = { 1: 'B', 2: 'x'.repeat(5000) }) {
    const { newVersionedAttemptId } = await import('@/lib/discere/grade-client')
    const { POST } = await import('@/app/api/sim/[subject]/grade/route')
    const attemptId = await newVersionedAttemptId(javni.revision, javni.contentVersion)
    return POST(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({
      examKey: KEY, attemptId, revision: javni.revision, contentVersion: javni.contentVersion, answers, examMode: true, durationSec: 60,
    }) }), { params: Promise.resolve({ subject: 'kem' }) })
  }

  it.each(['exam', 'practice'])('ni plaćenom paketu ne šalje rješenje prije predaje (%s)', async mode => {
    const response = await dohvati(mode)
    const text = await response.text()
    expect(response.status).toBe(200)
    expect(JSON.parse(text)).toMatchObject({ keys: 'none', revision: javni.revision })
    expect(text).not.toMatch(/"(answer|explanation|rubric)"/)
  })

  it('ne otvara ispit bez tajnog dijela', async () => {
    vi.stubEnv('ISPITNA_BAZA_TAJNO', '')
    const response = await dohvati()
    expect(response.status).toBe(503)
    expect((await response.json()).error).toBe('Ovaj ispit još nije objavljen.')
  })

  it('ispit i službeni odgovori besplatni su uz račun, a objašnjenja nisu', async () => {
    mocks.tier = 'free'
    const ispit = await dohvati('practice')
    expect(ispit.status).toBe(200)
    expect(await ispit.text()).not.toMatch(/"(answer|explanation|rubric)"/)
    const { review } = await (await predaj()).json()
    expect(review).toMatchObject({ explanationsLocked: true, official: { 1: { answer: { correct: ['B'] } } } })
    expect(JSON.stringify(review)).not.toContain('Zato što ne.')
  })

  it('neobjavljen predmet ne postoji u produkciji', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect((await dohvati()).status).toBe(404)
    expect((await predaj()).status).toBe(404)
  })

  it('nakon predaje sprema rezultat i vraća samo dopuštena polja ključa', async () => {
    const response = await predaj()
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.summary).toMatchObject({ earnedPoints: 1, autoPossiblePoints: 1, manualPossiblePoints: 4, maxPoints: 5 })
    expect(body.review.official).toEqual({ 1: { answer: { source: 'official', correct: ['B'] }, explanation: { text: 'Zato što ne.', source: 'maturiraj' } } })
    expect(body.review.manual[2].rubric).toEqual([{ text: 'Kriterij', points: 4 }])
    expect(mocks.rows).toMatchObject([{ attempt_id: `exam:kem:${KEY}`, source: 'ispit', verified: true }])
  })

  it('prva predaja ostaje službena, a druga je vježba bez zapisa', async () => {
    const prva = await (await predaj({ 1: 'A' })).json()
    expect(prva).toMatchObject({ serverSaved: true, summary: { earnedPoints: 0 } })
    expect(await (await predaj({ 1: 'A' })).json()).toMatchObject({ serverSaved: true })
    const druga = await predaj({ 1: 'B' })
    expect(druga.status).toBe(200)
    expect(await druga.json()).toMatchObject({ repeated: true, serverSaved: false, summary: { earnedPoints: 1 } })
    expect(mocks.rows).toHaveLength(1)
    expect(mocks.rows[0].answers).toEqual({ 1: 'A' })
  })
})
