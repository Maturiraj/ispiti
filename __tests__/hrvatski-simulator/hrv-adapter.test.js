import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import * as source from '@/app/discere/hrvatski/simulator/data/exams/index.js'
import { EXP_DISTRAKTORI } from '@/app/discere/hrvatski/simulator/data/distraktoriData.js'
import * as publicIndex from '@/app/discere/hrvatski/simulator/hrvatskiSimulatorData.js'
import { isConfirmed } from '@/app/discere/hrvatski/simulator/data/rokovi.js'
import { hrvAdapter, PUBLIC_QUESTION_FIELDS } from '@/lib/exam-secrets/subjects/hrv'
import { SECRET_FIELDS, stripQuestions } from '@/lib/exam-secrets'
import { buildPublicData, DATA_DIR, serialize } from '../../scripts/qa/gen-hrv-index.mjs'

const { EXAMS, ESEJI } = source
const keys = Object.keys(EXAMS)

/** Izračun dosadašnjeg ekrana ispita: neovisno mjerilo, zato se ne uvozi. */
function clientScore(exam, answers) {
  const autoQ = exam.qs.filter(q => q.type === 'mc')
  const correct = q => answers[q.id] === q.sol.cl
  const cor = autoQ.filter(correct).length
  const pct = autoQ.length > 0 ? Math.round(cor / autoQ.length * 100) : 0
  const mcBod = exam.year >= 2023 ? 62 : exam.year >= 2017 ? 80 : exam.year >= 2010 ? 72 : 60
  const topicBreakdown = {}
  for (const q of autoQ) {
    const topic = topicBreakdown[q.topic || 'ostalo'] ??= { correct: 0, total: 0 }
    topic.total += 1
    if (correct(q)) topic.correct += 1
  }
  return {
    cor, pct, total: autoQ.length, topicBreakdown,
    bodovi: Math.round(cor / Math.max(autoQ.length, 1) * mcBod),
    grade: pct >= 90 ? 5 : pct >= 75 ? 4 : pct >= 60 ? 3 : pct >= 50 ? 2 : 1,
    xpGain: Math.round((pct / 100) * autoQ.length * 2 + (pct >= 70 ? 20 : 0)),
  }
}

const right = q => q.type === 'mat' ? Object.fromEntries(q.sol.pairs.map(p => [p.l, p.r])) : q.sol.cl
const wrong = q => q.type === 'mat' ? { [q.items[0]]: 'x' } : [...'ABCD'].find(l => l !== q.sol.cl)
/** Prazno, udjeli oko svake granice ocjene i djelomično riješeno. */
const answerSets = exam => [
  {},
  ...[1, 0.9, 0.75, 0.6, 0.5, 0.3, 0].map(share => Object.fromEntries(
    exam.qs.map((q, i) => [q.id, i < exam.qs.length * share ? right(q) : wrong(q)]))),
  Object.fromEntries(exam.qs.filter((_, i) => i % 3).map((q, i) => [q.id, i % 2 ? right(q) : wrong(q)])),
]

describe('hrvatski na poslužitelju', () => {
  it('daje isti rezultat kao dosadašnji ekran, na svim ispitima', async () => {
    let compared = 0
    for (const key of keys) {
      const exam = await hrvAdapter.loadPublic(key)
      const secrets = await hrvAdapter.loadSecrets(key)
      for (const answers of answerSets(EXAMS[key])) {
        const { scores, parts: _parts, ...result } = hrvAdapter.score(stripQuestions(exam.qs, hrvAdapter.publicFields), secrets, answers, exam.meta)
        // Ispiti s povezivanjem namjerno daju drukčiji zbroj; njih provjerava idući test.
        if (!EXAMS[key].qs.some(q => q.type === 'mat')) {
          const expected = clientScore(EXAMS[key], answers)
          // Dok zbroj bodova roka nije potvrđen, bodovi su broj točnih čestica.
          if (!isConfirmed(key, 'test.points')) expected.bodovi = expected.cor
          expect(result, key).toEqual(expected)
        }
        expect(Object.keys(scores)).toHaveLength(EXAMS[key].qs.length)
        compared += 1
      }
    }
    expect(compared).toBe(64 * 9)
  })

  it('povezivanje se boduje po čestici i ulazi u rezultat', async () => {
    let found = 0
    for (const key of keys) {
      const mat = EXAMS[key].qs.filter(q => q.type === 'mat')
      if (!mat.length) continue
      found += mat.length
      const exam = await hrvAdapter.loadPublic(key)
      const secrets = await hrvAdapter.loadSecrets(key)
      const pairs = mat.reduce((sum, q) => sum + q.sol.pairs.length, 0)
      const total = EXAMS[key].qs.length - mat.length + pairs
      const full = hrvAdapter.score(exam.qs, secrets, Object.fromEntries(mat.map(q => [q.id, right(q)])), exam.meta)
      expect(full).toMatchObject({ cor: pairs, total })
      for (const q of mat) expect(full.scores[q.id]).toBe(true)
      // Jedan pogrešan par oduzima samo svoj bod.
      const [first] = mat
      const partial = { ...right(first), [first.sol.pairs[0].l]: 'x' }
      const result = hrvAdapter.score(exam.qs, secrets, { [first.id]: partial }, exam.meta)
      const count = first.sol.pairs.length
      expect(result).toMatchObject({ cor: count - 1, total, parts: { [first.id]: { correct: count - 1, total: count } } })
      expect(result.scores[first.id]).toBe(false)
      for (const bad of [null, 'A', [], 7, { __proto__: null }]) {
        expect(hrvAdapter.score(exam.qs, secrets, { [first.id]: bad }, exam.meta).cor).toBe(0)
      }
    }
    expect(found).toBe(3)
  })

  it('zadatak bez ključa ne ulazi ni u bodove ni u najveći zbroj', () => {
    const qs = [{ id: '1', type: 'mc', opts: ['a', 'b'] }, { id: '2', type: 'mc', opts: ['a', 'b'] }]
    const result = hrvAdapter.score(qs, { 1: { sol: { cl: 'A' } }, 2: {} }, { 1: 'A', 2: 'A' })
    expect(result).toMatchObject({ cor: 1, total: 1, pct: 100, scores: { 1: true, 2: null } })
  })

  it('javni ispit ima sve zadatke, tekstualne id-eve i nijedno tajno polje', async () => {
    expect(PUBLIC_QUESTION_FIELDS.filter(field => SECRET_FIELDS.includes(field))).toEqual([])
    for (const key of keys) {
      const { qs, meta } = await hrvAdapter.loadPublic(key)
      expect(qs.map(q => q.id)).toEqual(EXAMS[key].qs.map(q => String(q.id)))
      expect(new Set(qs.map(q => q.id)).size).toBe(qs.length)
      for (const q of qs) expect(Object.keys(q).filter(field => !PUBLIC_QUESTION_FIELDS.includes(field))).toEqual([])
      expect(meta).toMatchObject({ year: EXAMS[key].year, fullLabel: `${EXAMS[key].year} ${EXAMS[key].label}` })
    }
    expect(await hrvAdapter.loadPublic('1999_ljeto_A')).toBeNull()
    expect(await hrvAdapter.loadPublic('constructor')).toBeNull()
  })

  it('tajni zapis nosi rješenje i sva objašnjenja krivih odgovora', async () => {
    for (const key of keys) {
      const secrets = await hrvAdapter.loadSecrets(key)
      for (const q of EXAMS[key].qs) {
        const secret = secrets[String(q.id)]
        expect(secret.sol).toEqual(q.sol)
        expect(secret.exp).toBe(q.exp)
        // Zapis koji službeni odgovor opisuje kao pogrešan ne izlazi.
        const wrong = EXP_DISTRAKTORI[`${key}__${q.id}`] ?? null
        expect(secret.distraktori ?? null).toEqual(wrong && q.sol.cl in wrong ? null : wrong)
      }
    }
  })

  it('model-ključ eseja daje samo poslužitelj', async () => {
    for (const key of Object.keys(ESEJI)) expect((await hrvAdapter.loadWriting(key)).source.ocjenaKljuc).toBe(ESEJI[key].ocjenaKljuc)
    expect(await hrvAdapter.loadWriting('nema')).toBeNull()
  })
})

describe('javni podaci simulatora', () => {
  const generated = buildPublicData(source)
  const read = name => readFileSync(path.join(DATA_DIR, name), 'utf8')

  it.each(Object.keys(generated))('%s je usklađen s izvorom', name => {
    expect(read(name)).toBe(serialize(generated[name]))
  })

  it('popis ima broj zadataka i tema, bez zadataka', () => {
    expect(Object.keys(publicIndex.EXAMS)).toEqual(keys)
    for (const key of keys) {
      const { qCount, topics, qs } = publicIndex.EXAMS[key]
      expect(qs).toBeUndefined()
      expect(qCount).toBe(EXAMS[key].qs.length)
      expect(Object.values(topics).reduce((a, b) => a + b, 0)).toBe(qCount)
    }
  })

  it('nijedna javna datoteka ne sadrži rješenje ni model-ključ', () => {
    const text = Object.keys(generated).map(read).join('')
    for (const field of ['sol', 'exp', 'ocjenaKljuc', 'distraktori']) expect(text).not.toContain(`"${field}"`)
    for (const { ocjenaKljuc } of Object.values(ESEJI)) expect(text).not.toContain(JSON.stringify(ocjenaKljuc).slice(1, -1))
  })
})
