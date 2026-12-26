import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import rokovi from '@/app/discere/hrvatski/simulator/data/rokovi.json'
import { getRok, rokEseja } from '@/app/discere/hrvatski/simulator/data/rokovi.js'
import { EXAMS, ESEJI, SAZECI } from '@/app/discere/hrvatski/simulator/hrvatskiSimulatorData.js'
import { scoreExam } from '@/app/discere/hrvatski/simulator/utils/scoring.js'

const DIR = path.resolve(__dirname, '../../app/discere/hrvatski/simulator')
const positive = value => Number.isInteger(value) && value > 0
const valueAt = (rok, name) => name.split('.').reduce((value, part) => value?.[part], rok)

describe('podaci po roku', () => {
  it('svaki ispit, esej i sažetak ima svoj zapis', () => {
    expect(Object.keys(rokovi).sort()).toEqual(Object.keys(EXAMS).sort())
    for (const [key, rok] of Object.entries(rokovi)) {
      expect([rok.test.trajanjeMin, rok.test.bodovi, rok.esej.bodovi].every(positive), key).toBe(true)
      expect(rok.granice, key).toHaveLength(4)
      expect([...rok.granice].sort((a, b) => a - b), key).toEqual(rok.granice)
      // Popis nepotvrđenog navodi samo podatke koji postoje.
      for (const name of rok.nepotvrdeno) expect(valueAt(rok, name), `${key} ${name}`).toBeDefined()
    }
    for (const [part, map] of [['esej', ESEJI], ['sazetak', SAZECI]]) {
      for (const task of Object.values(map)) {
        const rok = getRok(rokEseja(task))[part]
        expect([task.trajanje, task.minRijeci, task.maxRijeci], task.key).toEqual([rok.trajanjeMin, rok.minRijeci, rok.maxRijeci])
      }
    }
    expect(getRok('custom_session')).toBeNull()
    expect(getRok('constructor')).toBeNull()
  })

  it('bodovi i granice dolaze iz roka, a vježba bez roka nosi bod po čestici', () => {
    const qs = Array.from({ length: 10 }, (_, i) => ({ id: String(i), type: 'mc', opts: ['a', 'b'], sol: { cl: 'A' } }))
    const answers = Object.fromEntries(qs.slice(0, 5).map(q => [q.id, 'A']))
    expect(scoreExam(qs, answers, '2024_ljeto').bodovi).toBe(Math.round(rokovi['2024_ljeto'].test.bodovi / 2))
    expect(scoreExam(qs, answers)).toMatchObject({ bodovi: 5, total: 10, grade: 2 })
  })

  it('kod ne računa trajanje, bodove ni ocjenu iz godine', () => {
    const files = readdirSync(DIR, { recursive: true }).filter(name => /\.jsx?$/.test(name) && !name.startsWith('data'))
    const hits = files.filter(name => /(year|godin\w*|parseInt\([^)]*\))\s*>=?\s*20(17|23)/.test(readFileSync(path.join(DIR, name), 'utf8')))
    expect(hits).toEqual([])
  })
})
