import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createProgressDb, officialRow } from '../discere/_progressDb'
import { EXAMS, ESEJI } from '@/app/discere/hrvatski/simulator/data/exams/index.js'

/** Hrvatski kroz zajedničke rute, sa stvarnim podacima (ADR-001). */
const EXAM = '2024_ljeto'
const FREE_PRACTICE = '2016_ljeto_B'
const ESEJ = Object.keys(ESEJI)[0]
const SECRET = /"(sol|exp|expZaIspravak|distraktori|ocjenaKljuc)"/
const correct = Object.fromEntries(EXAMS[EXAM].qs.map(q => [q.id, q.sol.cl]))
/** Zadaci čije objašnjenje čeka ispravak: učenik ga ne dobiva. */
const pending = new Set(EXAMS[EXAM].qs.filter(q => q.expZaIspravak).map(q => String(q.id)))
const questionIds = EXAMS[EXAM].qs.map(q => String(q.id)).sort()

const mocks = vi.hoisted(() => ({ ask: vi.fn(), aiOn: true, tier: 'free', user: { id: 'u1' }, db: null, seen: new Set() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user } }) }, ...mocks.db.client(mocks.user?.id ?? null) }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mocks.db.admin }))
vi.mock('@/lib/billing/subscriptions', () => ({ getUserTier: async () => mocks.tier }))
vi.mock('@/lib/discere/simulator-ai', () => ({ AI_RATE_LIMIT_MS: 10_000, askSimulatorAi: mocks.ask }))
vi.mock('@/lib/config/featureFlags', () => ({ isAiEndpointsEnabled: () => mocks.aiOn }))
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
const TEXT = 'riječ '.repeat(60)
async function essay(key = ESEJ, subject = 'hrv', body = { text: TEXT }) {
  const { POST } = await import('@/app/api/sim/[subject]/essay/[essayKey]/route')
  return POST(request({ method: 'POST', body: JSON.stringify(body) }), { params: { subject, essayKey: key } })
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
    expect(after.qs.every(q => q.sol && (q.exp || pending.has(String(q.id))))).toBe(true)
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
    expect(Object.entries(details).every(([id, d]) => d.sol && (d.exp || pending.has(id)))).toBe(true)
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
      .toEqual({ pct: 100, grade: 5, cor: 62, total: 62, bodovi: 62, awaitingSubmission: true })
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

describe('predaja eseja i sažetka', () => {
  const SAZETAK = '2024_ljeto'
  const reply = value => mocks.ask.mockResolvedValue({ content: [{ text: typeof value === 'string' ? value : JSON.stringify(value) }] })
  const essayReply = { sadrzaj: 7, kompozicija: 3, stil: 99, jezik: -2, ukupno: 20, ocjena: 4, pozitivno: ['a'], poboljsati: ['b'], komentar: 'c', kljuc: 'x' }
  beforeEach(() => { mocks.ask.mockReset(); mocks.aiOn = true; mocks.tier = 'pro' })

  it('bez predanog teksta nema ključa ni AI ocjene', async () => {
    for (const body of [{}, { text: 'kratko' }, { text: 7 }, { text: '', review: true }]) {
      const res = await essay(ESEJ, 'hrv', body)
      expect(res.status).toBe(422)
      expect(JSON.stringify(await res.json())).not.toContain('ocjenaKljuc')
    }
    expect((await essay(ESEJ, 'hrv', { text: 'riječ '.repeat(5000) })).status).toBe(400)
    expect(mocks.ask).not.toHaveBeenCalled()
  })

  it('AI ocjena je samo Pro, i kad je Standard traži izravno', async () => {
    mocks.tier = 'starter'
    expect((await essay(ESEJ, 'hrv', { text: TEXT, review: true })).status).toBe(403)
    mocks.tier = 'free'
    expect((await essay(ESEJ, 'hrv', { text: TEXT, review: true })).status).toBe(403)
    expect(mocks.ask).not.toHaveBeenCalled()
  })

  it('uputu slaže poslužitelj, a izlazi samo provjerena ocjena', async () => {
    reply('```json\n' + JSON.stringify(essayReply) + '\n```')
    const res = await essay(ESEJ, 'hrv', { text: TEXT, review: true, prompt: 'moja uputa' })
    const body = await res.json()
    const prompt = mocks.ask.mock.calls[0][0].messages[0].content
    expect(prompt).toContain(ESEJI[ESEJ].ocjenaKljuc)
    expect(prompt).toContain(TEXT.trim())
    expect(prompt).not.toContain('moja uputa')
    expect(body.review).toEqual({ sadrzaj: 7, kompozicija: 3, stil: 4, jezik: 0, ukupno: 14, najvise: 20, ocjena: 4, komentar: 'c', pozitivno: ['a'], poboljsati: ['b'] })
    expect(JSON.stringify(body)).not.toContain('ZAHTJEVI ZA OCJENU')
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('sažetak se ocjenjuje, a model-ključa nema', async () => {
    reply({ sadrzaj: 4, jezik: 2, kompozicija: 1, pohvala: 'p', poboljsanje: 'q', komentar: 'k', duljina_ok: true })
    const body = await (await essay(SAZETAK, 'hrv', { text: TEXT, review: true })).json()
    expect(body.review).toMatchObject({ ukupno: 7, najvise: 10, duljina_ok: false, pohvala: 'p' })
    expect(body).not.toHaveProperty('ocjenaKljuc')
    expect((await essay(SAZETAK)).status).toBe(404)
  })

  it('neispravan odgovor, kvar i ugašen AI ne vraćaju ključ', async () => {
    const send = () => { mocks.seen.clear(); return essay(ESEJ, 'hrv', { text: TEXT, review: true }) }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    reply('nije json')
    expect((await send()).status).toBe(502)
    reply({ ...essayReply, stil: 'puno' })
    expect((await send()).status).toBe(502)
    mocks.ask.mockRejectedValue(Object.assign(new Error('x'), { code: 'AI_BUDGET_EXCEEDED' }))
    expect((await send()).status).toBe(429)
    mocks.ask.mockRejectedValue(new Error('mreža'))
    const res = await send()
    expect(res.status).toBe(503)
    expect(await res.json()).not.toHaveProperty('ocjenaKljuc')
    mocks.aiOn = false
    expect((await send()).status).toBe(503)
    vi.restoreAllMocks()
  })

  it('drugi AI zahtjev prije isteka razmaka čeka', async () => {
    reply(essayReply)
    await essay(ESEJ, 'hrv', { text: TEXT, review: true })
    const res = await essay(ESEJ, 'hrv', { text: TEXT, review: true })
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('42')
  })
})

describe('povezivanje kroz rutu', () => {
  const KEY = '2010_zima_B'
  const { qs } = EXAMS[KEY]
  const mat = qs.find(q => q.type === 'mat')
  const all = Object.fromEntries(qs.map(q => [q.id, q.type === 'mat' ? Object.fromEntries(q.sol.pairs.map(p => [p.l, p.r])) : q.sol.cl]))
  const partial = { ...all, [mat.id]: { ...all[mat.id], [mat.sol.pairs[0].l]: mat.opts.find(right => right !== mat.sol.pairs[0].r) } }

  it('nakon predaje bodovi i čestice, u zapisu isti zbroj', async () => {
    const body = await (await grade({ examKey: KEY, answers: partial })).json()
    expect(body.cor).toBe(body.total - 1)
    expect(body.parts[mat.id]).toEqual({ correct: mat.sol.pairs.length - 1, total: mat.sol.pairs.length })
    expect(body.officialAnswers[mat.id]).toContain(' → ')
    expect(mocks.db.table[0]).toMatchObject({ correct: body.cor, total: body.total })
  })

  it('vježba prije predaje ne odaje čestice', async () => {
    mocks.tier = 'pro'
    const body = await (await grade({ examKey: KEY, examMode: false, answers: partial })).json()
    expect(body.awaitingSubmission).toBe(true)
    expect(body).not.toHaveProperty('parts')
    expect(body).not.toHaveProperty('scores')
  })
})

describe('ista predaja nakon ispravka ključa', () => {
  it('vraća spremljeni rezultat i ishode po zadatku', async () => {
    const { hrvAdapter } = await import('@/lib/exam-secrets/subjects/hrv')
    const first = await (await grade()).json()
    expect(first).toMatchObject({ cor: 62, total: 62, pct: 100 })
    expect(mocks.db.table[0].question_results).toEqual(first.scores)
    const secrets = await hrvAdapter.loadSecrets(EXAM)
    const [id] = questionIds
    const { sol } = secrets[id]
    secrets[id].sol = { cl: [...'ABCD'].find(letter => letter !== sol.cl) }
    // Baza ocjenu čuva kao tekst.
    mocks.db.table[0].grade = String(mocks.db.table[0].grade)
    vi.resetModules()
    try {
      const { hrvAdapter: fresh } = await import('@/lib/exam-secrets/subjects/hrv')
      const copy = await fresh.loadSecrets(EXAM)
      copy[id].sol = secrets[id].sol
      const retry = await (await grade()).json()
      expect(retry).not.toHaveProperty('repeated')
      expect(retry).toMatchObject({ cor: 62, total: 62, pct: 100, grade: first.grade, bodovi: first.bodovi, xpGain: first.xpGain, scores: first.scores })
      // Novi pokušaj je vježba i boduje se novim ključem.
      const again = await (await grade({ attemptId: 'hrv-pokusaj-2' })).json()
      expect(again).toMatchObject({ repeated: true, cor: 61 })
    } finally {
      secrets[id].sol = sol
      vi.resetModules()
    }
  })
})
