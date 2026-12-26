import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createProgressDb, officialRow } from '../discere/_progressDb'
import { EXAMS, ESEJI } from '@/app/discere/hrvatski/simulator/data/exams/index.js'

/** Hrvatski kroz zajedničke rute, sa stvarnim podacima (ADR-001). */
const EXAM = '2024_ljeto'
const FREE_PRACTICE = '2016_ljeto_B'
const ESEJ = Object.keys(ESEJI)[0]
const SECRET = /"(sol|exp|distraktori|ocjenaKljuc)"/
const correct = Object.fromEntries(EXAMS[EXAM].qs.map(q => [q.id, q.sol.cl]))
const questionIds = EXAMS[EXAM].qs.map(q => String(q.id)).sort()

const mocks = vi.hoisted(() => ({ tier: 'free', user: { id: 'u1' }, db: null, seen: new Set() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user } }) }, ...mocks.db.client(mocks.user?.id ?? null) }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mocks.db.admin }))
vi.mock('@/lib/billing/subscriptions', () => ({ getUserTier: async () => mocks.tier }))
vi.mock('@/lib/rate-limit', () => {
  const checkRateLimit = async (user, route) => {
    const key = `${user}|${route}`
    if (mocks.seen.has(key)) return { limited: true, retryAfterSec: 42 }
    mocks.seen.add(key)
    return { limited: false, retryAfterSec: 0 }
  }
  return {
    checkRateLimit,
    consumeRateLimitSlots: async (user, slots, keyFor) => {
      for (const slot of slots) if (!(await checkRateLimit(user, keyFor(slot))).limited) return { ok: true, retryAfterSec: 0 }
      return { ok: false, retryAfterSec: 60 }
    },
  }
})

function useDb(rows = []) {
  mocks.db = createProgressDb({ rows, rateLimits: () => mocks.seen })
}
const official = (user_id = 'u1', exam_key = EXAM) => officialRow({ user_id, subject: 'hrv', exam_key })
const request = init => new Request('http://localhost/', init)

async function get(key, mode) {
  const { GET } = await import('@/app/api/sim/[subject]/exam/[examKey]/route')
  return GET(new Request(`http://localhost/?mode=${mode}`), { params: { subject: 'hrv', examKey: key } })
}
async function grade(body) {
  const { POST } = await import('@/app/api/sim/[subject]/grade/route')
  return POST(request({
    method: 'POST', body: JSON.stringify({ examKey: EXAM, examMode: true, attemptId: 'hrv-pokusaj-1', answers: correct, ...body }),
  }), { params: { subject: 'hrv' } })
}
async function essay(key = ESEJ, subject = 'hrv') {
  const { GET } = await import('@/app/api/sim/[subject]/essay/[essayKey]/route')
  return GET(request(), { params: { subject, essayKey: key } })
}
async function submitted(subject = 'hrv') {
  const { GET } = await import('@/app/api/sim/[subject]/submitted/route')
  return GET(request(), { params: { subject } })
}

beforeEach(() => {
  vi.resetModules()
  mocks.tier = 'free'
  mocks.user = { id: 'u1' }
  mocks.seen = new Set()
  useDb()
})

describe('dohvat ispita', () => {
  it.each(['free', 'starter', 'pro'])('%s: ispit prije predaje nema rješenja', async tier => {
    mocks.tier = tier
    const raw = await (await get(EXAM, 'exam')).text()
    expect(JSON.parse(raw)).toMatchObject({ key: EXAM, keys: 'none', meta: { year: 2024 } })
    expect(JSON.parse(raw).qs).toHaveLength(EXAMS[EXAM].qs.length)
    expect(raw).not.toMatch(SECRET)
  })

  it('besplatna vježba ima prva tri zadatka bez rješenja, i nakon predaje', async () => {
    useDb([official(), official('u1', FREE_PRACTICE)])
    for (const key of [EXAM, FREE_PRACTICE]) {
      const raw = await (await get(key, 'practice')).text()
      expect(JSON.parse(raw).qs).toHaveLength(3)
      expect(raw).not.toMatch(SECRET)
    }
  })

  it('plaćena vježba otvara rješenja tek nakon vlastite predaje tog ispita', async () => {
    mocks.tier = 'starter'
    useDb([official('u2'), official('u1', '2025_ljeto')])
    const before = await (await get(EXAM, 'practice')).text()
    expect(JSON.parse(before)).toMatchObject({ keys: 'none', awaitingSubmission: true })
    expect(before).not.toMatch(SECRET)
    useDb([official()])
    const after = await (await get(EXAM, 'practice')).json()
    expect(after.keys).toBe('full')
    expect(after.qs.every(q => q.sol && q.exp)).toBe(true)
    expect(after.qs.some(q => q.distraktori)).toBe(true)
  })
})

describe('predaja', () => {
  it('free dobiva ocjenu, bodove, točno/netočno i službene odgovore, bez razrade', async () => {
    const raw = await (await grade()).text()
    const body = JSON.parse(raw)
    expect(body).toMatchObject({ pct: 100, grade: 5, cor: 62, total: 62, bodovi: 62 })
    expect(Object.keys(body.scores).sort()).toEqual(questionIds)
    expect(body.officialAnswers).toEqual(correct)
    expect(raw).not.toMatch(SECRET)
    expect(mocks.db.inserts).toHaveLength(1)
    expect(mocks.db.inserts[0]).toMatchObject({
      subject: 'hrv', exam_key: EXAM, exam_label: `2024 ${EXAMS[EXAM].label}`, razina: null,
      verified: true, source: 'ispit', attempt_id: `exam:hrv:${EXAM}`,
    })
    expect(Object.keys(mocks.db.inserts[0].answers)).toHaveLength(62)
  })

  it('Standard uz rezultat dobiva rješenja, obrazloženja i objašnjenja krivih odgovora', async () => {
    mocks.tier = 'starter'
    const { details } = await (await grade({ answers: {} })).json()
    expect(Object.keys(details).sort()).toEqual(questionIds)
    expect(Object.values(details).every(d => d.sol && d.exp)).toBe(true)
    expect(Object.values(details).some(d => d.distraktori)).toBe(true)
  })

  it('ponovljen ispit je vježba bez novog zapisa i XP-a', async () => {
    useDb([official()])
    expect(await (await grade({ attemptId: 'hrv-pokusaj-2' })).json()).toMatchObject({ repeated: true, xpGain: 0 })
    expect(mocks.db.inserts).toHaveLength(0)
  })
})

describe('vježba prije prve predaje', () => {
  const practise = answers => grade({ examMode: false, answers })

  it('free ne dobiva rezultat, a dohvat kaže da se ispit prvo predaje', async () => {
    expect(await (await get(EXAM, 'practice')).json()).toMatchObject({ keys: 'none', awaitingSubmission: true })
    expect(await (await practise(correct)).json()).toEqual({ awaitingSubmission: true })
    useDb([official()])
    expect(await (await get(EXAM, 'practice')).json()).not.toHaveProperty('awaitingSubmission')
  })

  it('Standard dobiva samo zbroj, i to za potpunu vježbu', async () => {
    mocks.tier = 'starter'
    const { [questionIds[0]]: _missing, ...partial } = correct
    expect((await practise(partial)).status).toBe(422)
    expect(await (await practise(correct)).json())
      .toEqual({ pct: 100, grade: 5, cor: 62, total: 62, bodovi: 62, xpGain: 144, awaitingSubmission: true })
  })
})

describe('popis predanih ispita', () => {
  it('sadrži samo vlastite potvrđene ispite predmeta', async () => {
    useDb([official(), official('u2', '2023_ljeto'), { ...official('u1', '2022_ljeto_A'), verified: false },
      officialRow({ user_id: 'u1', subject: 'eng', exam_key: 'x' })])
    const res = await submitted()
    expect(await res.json()).toEqual({ keys: [EXAM] })
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(res.headers.get('Vary')).toBe('Cookie')
  })

  it('traži prijavu i poznat predmet', async () => {
    expect((await submitted('bio')).status).toBe(404)
    mocks.user = null
    expect((await submitted()).status).toBe(401)
  })
})

describe('model-ključ eseja', () => {
  it.each(['starter', 'pro'])('%s ga dobiva, bez predmemoriranja', async tier => {
    mocks.tier = tier
    const res = await essay()
    expect(await res.json()).toEqual({ key: ESEJ, ocjenaKljuc: ESEJI[ESEJ].ocjenaKljuc })
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(res.headers.get('Vary')).toBe('Cookie')
  })

  it('free i gost ga ne dobivaju', async () => {
    const free = await essay()
    expect(free.status).toBe(403)
    expect(await free.json()).not.toHaveProperty('ocjenaKljuc')
    mocks.user = null
    expect((await essay()).status).toBe(401)
  })

  it('odbija nepoznat esej, predmet i neispravan ključ', async () => {
    mocks.tier = 'pro'
    expect((await essay('nema')).status).toBe(404)
    expect((await essay('toString')).status).toBe(404)
    expect((await essay(ESEJ, 'eng')).status).toBe(404)
    expect((await essay('../x')).status).toBe(400)
  })
})
