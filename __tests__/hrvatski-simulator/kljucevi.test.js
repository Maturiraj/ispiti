import { describe, expect, it } from 'vitest'
import { BROKEN_QS, EXAMS } from '@/app/discere/hrvatski/simulator/data/exams/index.js'
import { isConfirmed } from '@/app/discere/hrvatski/simulator/data/rokovi.js'
import simulatorIndex from '@/app/discere/hrvatski/simulator/data/simulatorIndex.json'
import { getMaxBodovi } from '@/app/discere/hrvatski/simulator/utils/scoring.js'
import { hrvAdapter } from '@/lib/exam-secrets/subjects/hrv'

/**
 * Oblik ključeva hrvatskog. Poruka navodi samo ispit i broj zadatka, nikad odgovor.
 * Zadaci koje aplikacija ne prikazuje (`broken` u izvoru) ne ulaze u broj.
 */
const LETTERS = 'ABCDEF'
const COUNTS = { 2010: { A: [73, 78, 77], B: [74, 73, 74] }, 2011: { A: [76, 75, 75], B: [74, 73, 76] }, 2012: { A: [72, 71, 71], B: [71, 67, 72] },
  2013: { A: [72, 72], B: [66, 70] }, 2014: { A: [71, 71], B: [68, 71] }, 2015: { A: [80, 79], B: [77, 80] }, 2016: { A: [79, 80], B: [80, 80] },
  2020: { A: [80, 71], B: [80, 72] } }
const SEASONS = ['ljeto', 'jesen', 'zima']
const expected = ({ year, season, razina }) => year >= 2023 ? 62 : COUNTS[year]?.[razina][SEASONS.indexOf(season)] ?? 80

describe('ključevi hrvatskog', () => {
  it('svaki rok ima očekivan broj zadataka i ključeva', async () => {
    for (const [key, exam] of Object.entries(EXAMS)) {
      const secrets = await hrvAdapter.loadSecrets(key)
      expect(exam.qs.length, key).toBe(expected(exam))
      expect(Object.keys(secrets).length, key).toBe(exam.qs.length)
    }
  })

  it('skriveni zadatak ne ulazi u prikaz, bodove, najveći zbroj ni ocjenu', async () => {
    const hidden = new Set(BROKEN_QS.map(q => `${q.examKey}#${q.id}`))
    expect(hidden.size).toBe(BROKEN_QS.length)
    for (const [key, exam] of Object.entries(EXAMS)) {
      const { qs, meta } = await hrvAdapter.loadPublic(key)
      const secrets = await hrvAdapter.loadSecrets(key)
      expect(qs.filter(q => hidden.has(`${key}#${q.id}`)), key).toEqual([])
      expect(Object.keys(secrets).filter(id => hidden.has(`${key}#${id}`)), key).toEqual([])
      expect(simulatorIndex.EXAMS[key].qCount, key).toBe(qs.length)

      const right = Object.fromEntries(exam.qs.map(q => [q.id, q.type === 'mat' ? Object.fromEntries(q.sol.pairs.map(p => [p.l, p.r])) : q.sol.cl]))
      const parts = exam.qs.reduce((sum, q) => sum + (q.type === 'mat' ? q.sol.pairs.length : 1), 0)
      const best = getMaxBodovi(key, parts)
      // Odgovor na skriveni zadatak, npr. iz starog nacrta, ništa ne mijenja.
      const stale = Object.fromEntries(BROKEN_QS.filter(q => q.examKey === key).map(q => [q.id, 'A']))
      expect(hrvAdapter.score(qs, secrets, { ...stale, ...right }, meta), key).toMatchObject({ cor: parts, total: parts, pct: 100, grade: 5, bodovi: best })
      expect(hrvAdapter.score(qs, secrets, stale, meta), key).toMatchObject({ cor: 0, total: parts, pct: 0, grade: 1, bodovi: 0 })
    }
  })

  it('oznake zadataka ostaju iz knjižice, i kad se neki sakrije', () => {
    for (const [key, exam] of Object.entries(EXAMS)) {
      const all = [...exam.qs, ...BROKEN_QS.filter(q => q.examKey === key)].map(q => String(q.id))
      expect(new Set(all).size, key).toBe(all.length)
    }
    // Rokovi s bodovima potvrđenima iz knjižice nemaju skrivenih zadataka.
    for (const { examKey } of BROKEN_QS) expect(isConfirmed(examKey, 'test.points'), examKey).toBe(false)
  })

  it('ključ je jedna od ponuđenih oznaka, a ponuda nema istih odgovora', async () => {
    const wrong = []
    for (const [key, exam] of Object.entries(EXAMS)) {
      for (const q of exam.qs) {
        if (q.type === 'mat') {
          const ok = q.sol.pairs.length === q.items.length && q.sol.pairs.every(p => q.items.includes(p.l) && q.opts.includes(p.r))
          if (!ok) wrong.push(`${key}#${q.id}`)
          continue
        }
        const known = LETTERS.slice(0, q.opts.length)
        const unique = new Set(q.opts.map(option => option.replace(/^[A-F][.)]\s+/, '').trim())).size === q.opts.length
        if (typeof q.sol?.cl !== 'string' || q.sol.cl.length !== 1 || !known.includes(q.sol.cl) || !unique) wrong.push(`${key}#${q.id}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it('uz zadatak ne stoji objašnjenje koje brani drugi odgovor', async () => {
    const wrong = []
    for (const [key, exam] of Object.entries(EXAMS)) {
      const secrets = await hrvAdapter.loadSecrets(key)
      for (const q of exam.qs) {
        const secret = secrets[q.id]
        if ('expZaIspravak' in secret || (q.expZaIspravak && secret.exp)) wrong.push(`${key}#${q.id}`)
        if (secret.distraktori && Object.hasOwn(secret.distraktori, secret.sol.cl ?? '')) wrong.push(`${key}#${q.id}`)
      }
    }
    expect(wrong).toEqual([])
  })
})
