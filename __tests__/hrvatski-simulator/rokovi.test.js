import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import rokovi from '@/app/discere/hrvatski/simulator/data/rokovi.json'
import { blockFor, isConfirmed, minutesText, rokEseja, structureFor, wordsText } from '@/app/discere/hrvatski/simulator/data/rokovi.js'
import { EXAM_STRUCTURE } from '@/lib/engleski-simulator/examStructure'
import { EXAMS, ESEJI, SAZECI } from '@/app/discere/hrvatski/simulator/hrvatskiSimulatorData.js'
import { scoreExam } from '@/app/discere/hrvatski/simulator/utils/scoring.js'

const DIR = path.resolve(__dirname, '../../app/discere/hrvatski/simulator')
const positive = value => Number.isInteger(value) && value > 0
const valueAt = (rok, name) => {
  const [id, field] = name.split('.')
  return field ? rok.blocks.find(block => block.id === id)?.[field] : rok[id]
}

describe('podaci po roku', () => {
  it('svaki ispit, esej i sažetak ima svoj zapis', () => {
    expect(Object.keys(rokovi).sort()).toEqual(Object.keys(EXAMS).sort())
    for (const [key, rok] of Object.entries(rokovi)) {
      // Isti oblik cjeline kao u lib/engleski-simulator/examStructure.js.
      const { blocks } = structureFor(key)
      expect(blocks.map(block => block.id), key).toEqual(['test', 'esej', ...(SAZECI[key] ? ['sazetak'] : [])])
      for (const block of blocks) {
        expect(Object.keys(EXAM_STRUCTURE.visa.blocks[0]).filter(field => !(field in block)), key).toEqual([])
        expect([block.minutes, block.points].every(positive), key).toBe(true)
      }
      expect(blocks.reduce((sum, block) => sum + block.weight, 0), key).toBeCloseTo(1)
      expect(rok.granice, key).toHaveLength(4)
      expect([...rok.granice].sort((a, b) => a - b), key).toEqual(rok.granice)
      // Popis nepotvrđenog navodi samo podatke koji postoje.
      for (const name of rok.nepotvrdeno) expect(valueAt(rok, name), `${key} ${name}`).toBeDefined()
    }
    for (const [part, map] of [['esej', ESEJI], ['sazetak', SAZECI]]) {
      for (const task of Object.values(map)) {
        const rok = blockFor(rokEseja(task), part)
        expect([task.trajanje, task.minRijeci, task.maxRijeci], task.key).toEqual([rok.minutes, rok.minWords, rok.maxWords])
      }
    }
    expect(structureFor('custom_session')).toBeNull()
    expect(structureFor('constructor')).toBeNull()
  })

  it('bodovi i granice dolaze iz roka, a vježba bez roka nosi bod po čestici', () => {
    const qs = Array.from({ length: 10 }, (_, i) => ({ id: String(i), type: 'mc', opts: ['a', 'b'], sol: { cl: 'A' } }))
    const answers = Object.fromEntries(qs.slice(0, 5).map(q => [q.id, 'A']))
    expect(scoreExam(qs, answers, '2024_ljeto').bodovi).toBe(Math.round(blockFor('2024_ljeto', 'test').points / 2))
    // Nepotvrđen zbroj bodova: točno / ukupno čestica.
    expect(isConfirmed('2010_zima_B', 'test.points')).toBe(false)
    expect(scoreExam(qs, answers, '2010_zima_B').bodovi).toBe(5)
    expect(scoreExam(qs, answers)).toMatchObject({ bodovi: 5, total: 10, grade: 2 })
  })

  it('potvrđeno je samo ono što ima izvor, a ostalo se prikazuje kao okvirno', () => {
    for (const [key, rok] of Object.entries(rokovi)) {
      const names = [...rok.blocks.flatMap(({ id }) => [`${id}.minutes`, `${id}.points`]), 'granice']
      if (names.some(name => isConfirmed(key, name))) expect(rok.izvor?.length, key).toBeGreaterThan(0)
      for (const url of rok.izvor ?? []) expect(url).toMatch(/^https:\/\/www\.ncvvo\.hr\//)
      for (const { id } of rok.blocks) {
        expect(isConfirmed(key, `${id}.minutes`), key).toBe(true)
        expect(rok.stranice[id], key).toBeGreaterThan(0)
      }
    }
    expect(minutesText('2024_ljeto', 'test')).toBe('100 min')
    expect(minutesText('2024_ljeto', 'esej')).toBe('160 min')
    expect(wordsText('2024_ljeto', 'esej')).toMatch(/^okvirno 440–\d+ riječi$/)
    expect(isConfirmed('custom_session', 'granice')).toBe(false)
  })

  it('kod ne računa trajanje, bodove ni ocjenu iz godine', () => {
    const files = readdirSync(DIR, { recursive: true }).filter(name => /\.jsx?$/.test(name) && !name.startsWith('data'))
    const hits = files.filter(name => /(year|godin\w*|parseInt\([^)]*\))\s*>=?\s*20(17|23)/.test(readFileSync(path.join(DIR, name), 'utf8')))
    expect(hits).toEqual([])
  })
})
