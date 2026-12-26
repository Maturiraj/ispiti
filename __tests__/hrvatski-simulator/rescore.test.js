import { afterEach, describe, expect, it, vi } from 'vitest'
import { EXAMS } from '@/app/discere/hrvatski/simulator/data/exams/index.js'
import { AWARDED } from '@/lib/exam-secrets/awarded'
import { examVersion, planRescore } from '@/lib/exam-secrets/rescore'
import { hrvAdapter } from '@/lib/exam-secrets/subjects/hrv'

const KEY = '2024_ljeto'
const answersOf = key => Object.fromEntries(EXAMS[key].qs.map(q => [String(q.id), q.type === 'mat' ? Object.fromEntries(q.sol.pairs.map(p => [p.l, p.r])) : q.sol.cl]))
const row = (extra = {}) => ({ id: 'r1', subject: 'hrv', exam_key: KEY, answers: answersOf(KEY), pct: 100, grade: '5', correct: 62, total: 62, ...extra })

afterEach(() => vi.restoreAllMocks())

describe('ponovni izračun', () => {
  it('nepromijenjen ključ ne mijenja nijedan zapis', async () => {
    expect(await planRescore([row()])).toEqual({ checked: 1, skipped: [], changes: [] })
  })

  it('ispravljen ključ mijenja verziju i rezultat, a odgovori ostaju', async () => {
    const before = await examVersion('hrv', KEY)
    const secrets = structuredClone(await hrvAdapter.loadSecrets(KEY))
    const [id] = Object.keys(secrets)
    secrets[id].sol.cl = [...'ABCD'].find(letter => letter !== secrets[id].sol.cl)
    // Registry drži isti, zamrznuti adapter, pa se mijenja sam podatak.
    const original = await hrvAdapter.loadSecrets(KEY)
    const saved = original[id]
    original[id] = secrets[id]
    try {
      const source = row()
      const plan = await planRescore([source])
      expect(plan.changes).toHaveLength(1)
      expect(plan.changes[0]).toMatchObject({ id: 'r1', before: { pct: 100, correct: 62 }, after: { correct: 61, total: 62, pct: 98 } })
      expect(plan.changes[0].version).not.toBe(before)
      expect(source).toEqual(row())
    } finally { original[id] = saved }
    expect(await examVersion('hrv', KEY)).toBe(before)
  })

  it('stari zapisi dobivaju čestice povezivanja i bod svima', async () => {
    const mat = '2010_zima_B'
    const mc = EXAMS[mat].qs.filter(q => q.type === 'mc').length
    const awarded = '2015_ljeto_A'
    const plan = await planRescore([
      row({ id: 'mat', exam_key: mat, answers: answersOf(mat), correct: mc, total: mc }),
      row({ id: 'svi', exam_key: awarded, answers: {}, pct: 0, grade: '1', correct: 0, total: EXAMS[awarded].qs.length }),
    ])
    expect(plan.changes.map(({ id, after }) => [id, after.correct])).toEqual([
      ['mat', plan.changes[0].after.total], ['svi', AWARDED.hrv[awarded].length],
    ])
    expect(plan.changes[0].after.total).toBeGreaterThan(mc)
  })

  it('zapis bez ispita ili odgovora ostaje netaknut', async () => {
    expect(await planRescore([row({ id: 'a', exam_key: 'nema' }), row({ id: 'b', answers: null }), row({ id: 'c', subject: 'xyz' })]))
      .toEqual({ checked: 0, skipped: ['a', 'b', 'c'], changes: [] })
    expect(await examVersion('hrv', 'nema')).toBeNull()
  })
})
