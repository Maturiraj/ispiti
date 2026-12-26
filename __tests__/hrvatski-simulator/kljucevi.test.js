import { describe, expect, it } from 'vitest'
import { EXAMS } from '@/app/discere/hrvatski/simulator/data/exams/index.js'
import { hrvAdapter } from '@/lib/exam-secrets/subjects/hrv'

/**
 * Oblik ključeva hrvatskog. Poruka navodi samo ispit i broj zadatka, nikad odgovor.
 * Zadaci koje aplikacija ne prikazuje (`broken` u izvoru) ne ulaze u broj.
 */
const LETTERS = 'ABCDEF'
const COUNTS = { 2010: { A: [74, 78, 77], B: [75, 75, 74] }, 2011: { A: [76, 75, 75], B: [74, 73, 76] }, 2012: { A: [72, 72, 72], B: [72, 72, 72] },
  2013: { A: [72, 72], B: [69, 70] }, 2014: { A: [72, 72], B: [70, 72] }, 2015: { A: [80, 80], B: [77, 80] }, 2016: { A: [79, 80], B: [80, 80] },
  2020: { A: [80, 72], B: [80, 72] } }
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
