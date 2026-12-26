import { readFileSync, readdirSync } from 'node:fs'
import { expect, it } from 'vitest'
import { countUnanswered, isAnswered } from '@/lib/exam-secrets/complete'
import { hrvAdapter } from '@/lib/exam-secrets/subjects/hrv'
import { EXAMS } from '@/app/discere/hrvatski/simulator/hrvatskiSimulatorData'

it.each([
  ['jedan odgovor', { type: 'mc', opts: ['x', 'y'] }, ['A', 'B'], ['C', 'x', '', undefined, ['A']]],
  ['više odgovora', { type: 'ms', opts: ['x', 'y', 'z'], nsel: 2 }, [['A', 'C']], [['A'], ['A', 'A'], ['A', 'D'], 'AC', undefined]],
  ['povezivanje', { type: 'mat', items: ['1', ' 2'], rights: ['p', 'r'] }, [{ 1: 'p', 2: 'r' }, { 1: 'p', ' 2': 'p ' }], [{ 1: 'p' }, { 1: 'p', 2: 'x' }, {}, null]],
  ['dopunjavanje', { type: 'fb' }, ['riječ', 3], ['', '  ', undefined, [], ['a', '']]],
])('%s', (_, question, good, bad) => {
  for (const value of good) expect(isAnswered(question, value)).toBe(true)
  for (const value of bad) expect(isAnswered(question, value)).toBe(false)
})

// Svaki odgovor koji se može odabrati u sučelju mora proći, inače se vježba tog
// ispita ne bi mogla završiti.
it.each(['eng', 'soc'])('%s: ponuđeni odgovori svih ispita su potpuni', subject => {
  for (const file of readdirSync(`content/${subject}/exams`).filter(name => /^(vis_)?\d{4}/.test(name))) {
    const { qs } = JSON.parse(readFileSync(`content/${subject}/exams/${file}`, 'utf8'))
    const auto = qs.filter(q => !['sa', 'es'].includes(q.type))
    const scores = Object.fromEntries(auto.map(q => [q.id, false]))
    const answers = Object.fromEntries(auto.map(q => [q.id,
      q.type === 'ms' ? ['A', 'B', 'C', 'D', 'E'].slice(0, q.nsel ?? 2)
        : q.items ? Object.fromEntries(q.items.map((item, i) => [item, (q.rights ?? q.opts)[i % (q.rights ?? q.opts).length]]))
          : 'A']))
    expect(auto.length).toBeGreaterThan(0)
    expect(countUnanswered(qs, scores, answers), file).toBe(0)
    expect(countUnanswered(qs, scores, {}), file).toBe(auto.length)
  }
})

it('hrv: svaki ponuđeni odgovor svih ispita je potpun', async () => {
  for (const key of Object.keys(EXAMS)) {
    const { qs, meta } = await hrvAdapter.loadPublic(key)
    const secrets = await hrvAdapter.loadSecrets(key)
    const missing = answers => countUnanswered(qs, hrvAdapter.score(qs, secrets, answers, meta).scores, answers)
    expect(missing({}), key).toBe(qs.length)
    for (let choice = 0; choice < Math.max(...qs.map(q => q.opts.length)); choice += 1) {
      expect(missing(Object.fromEntries(qs.map(q => [q.id, q.items
        ? Object.fromEntries(q.items.map((item, i) => [item, q.opts[(i + choice) % q.opts.length]]))
        : 'ABCDEF'[choice % q.opts.length]]))), key).toBe(0)
    }
  }
})
