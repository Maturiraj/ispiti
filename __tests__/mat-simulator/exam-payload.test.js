import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { examLoaders } from '@/content/simulator/mat/exam-loaders'
import summary from '@/content/simulator/mat/summary.json'
import { stripQuestions } from '@/lib/exam-secrets'
import { matAdapter } from '@/lib/exam-secrets/subjects/mat'
import {
  MISMATCHED_FIGURES, NEUTRAL_FIGURES, SOLUTION_FIGURES, UNRENDERABLE_FIGURES,
} from '@/lib/exam-secrets/subjects/mat-figures'
import { isAnswerCorrect } from '@/lib/mat-grading'

/**
 * ADR-001 — matematika kroz zajedničke rute, nad svih 70 stvarnih ispita:
 * javna pitanja bez rješenja, ista ocjena kao u pregledniku i iste slike.
 */

const ROOT = path.resolve(__dirname, '..', '..')
const KEYS = Object.keys(examLoaders)
const json = (value) => JSON.parse(JSON.stringify(value))
const source = async (key) => {
  const { qs, qImages } = await examLoaders[key]()
  return { qs: qs.filter((q) => !q._META), qImages }
}

/** Izračun koji je do sada radio preglednik u useExamSession.finishExam. */
function browserScore(qs, answers) {
  const auto = qs.filter((q) => q.type !== 'proof' && q.type !== 'sa')
  const ok = (q) => isAnswerCorrect(q, answers[q.id]) === true
  const points = auto.reduce((sum, q) => sum + (q.points || 1), 0)
  const earned = auto.reduce((sum, q) => sum + (ok(q) ? q.points || 1 : 0), 0)
  const pct = Math.round((earned / points) * 100) || 0
  const topicBreakdown = {}
  for (const q of auto) {
    const topic = (topicBreakdown[q.topic || 'ostalo'] ??= { correct: 0, total: 0, points: 0, earned: 0 })
    topic.total += 1
    topic.points += q.points || 1
    if (ok(q)) { topic.correct += 1; topic.earned += q.points || 1 }
  }
  return {
    pct, topicBreakdown, bodovi: { earned, total: points },
    grade: pct >= 85 ? 5 : pct >= 70 ? 4 : pct >= 55 ? 3 : pct >= 40 ? 2 : 1,
    cor: auto.filter(ok).length, total: auto.length,
    xpGain: Math.round(pct * 0.5 + auto.length * 2 + (pct >= 70 ? 20 : 0)),
  }
}

const rightAnswer = (q) => q.sol?.cl ?? q.sol?.alt?.[0] ?? q.sol?.ans ?? ''
const ANSWER_SETS = {
  prazno: () => undefined,
  'sve točno': (q) => rightAnswer(q),
  'sve A': () => 'A',
  'svako drugo': (q, i) => (i % 2 ? rightAnswer(q) : '0'),
}

describe('matematika — javni payload i tajni dio', () => {
  it.each(KEYS)('%s: razdvajanje je potpuno i ocjena je ista', async (key) => {
    const original = await source(key)
    const exam = await matAdapter.loadPublic(key)
    const secrets = await matAdapter.loadSecrets(key)
    const publicQs = stripQuestions(exam.qs, matAdapter.publicFields)

    // Ruta šalje tekstualne oznake, a sažetak čuva njihov izvorni oblik.
    expect(publicQs.map((q) => q.id)).toEqual(original.qs.map((q) => String(q.id)))
    expect(summary.exams[key].map((row) => row.id)).toEqual(original.qs.map((q) => q.id))

    original.qs.forEach((q, i) => {
      const id = String(q.id)
      // JSON ne smije izgubiti nijedan dio zadatka ni rješenja.
      for (const field of ['type', 'topic', 'points', 'q', 'opts', 'context', 'graphType', 'graphRange']) {
        expect(json({ v: publicQs[i][field] }), `${id}.${field}`).toEqual(json({ v: q[field] }))
      }
      for (const field of ['steps', 'why', 'exp', 'warn', 'graphRef']) {
        expect(json({ v: secrets[id][field] }), `${id}.${field}`).toEqual(json({ v: q[field] }))
      }
      const { svgFn, ...sol } = q.sol
      const { svg, ...sent } = secrets[id].sol
      expect(json(sent), id).toEqual(json(sol))
      const name = `${key}__${id.replace(/,/g, '.')}`
      const figure = original.qImages[name]
      const drawn = q.img && figure && !UNRENDERABLE_FIGURES.has(name) ? renderToStaticMarkup(figure()) : undefined
      const hidden = SOLUTION_FIGURES.has(name) || MISMATCHED_FIGURES.has(name)
      const neutral = Object.hasOwn(NEUTRAL_FIGURES, name)
      const moved = SOLUTION_FIGURES.has(name) || neutral
      if (neutral) expect([undefined, drawn], id).not.toContain(publicQs[i].figure)
      else expect(publicQs[i].figure, id).toBe(hidden ? undefined : drawn)
      expect(svg, id).toBe(svgFn ? renderToStaticMarkup(createElement(svgFn)) : moved ? drawn : undefined)
      // Kad slike nema, učenik to vidi; ne vidi samo ono što pripada rješenju.
      expect(!!publicQs[i].figureMissing, id).toBe(!!q.img && !publicQs[i].figure && !SOLUTION_FIGURES.has(name))
      // Zadatak "nacrtaj graf" ne smije kao vlastitu sliku dobiti sliku rješenja.
      if (q.type === 'proof' && drawn) expect(publicQs[i].figure, id).not.toBe(svg)
      for (const field of ['sol', 'steps', 'why', 'exp', 'warn', 'graphRef', 'ex', 'intermediates']) {
        expect(publicQs[i], id).not.toHaveProperty(field)
      }
    })

    for (const [name, answer] of Object.entries(ANSWER_SETS)) {
      const answers = {}
      original.qs.forEach((q, i) => { const a = answer(q, i); if (a !== undefined) answers[q.id] = a })
      const { scores, ...result } = matAdapter.score(publicQs, secrets, answers)
      expect(result, name).toEqual(browserScore(original.qs, answers))
      for (const q of original.qs) {
        const manual = q.type === 'proof' || q.type === 'sa'
        expect(scores[String(q.id)], `${name}/${q.id}`).toBe(manual ? null : isAnswerCorrect(q, answers[q.id]))
      }
    }
  })

  it('nepostojeći ispit nema ni javni ni tajni dio', async () => {
    for (const key of ['1999_ljeto_A', 'constructor', '../index']) {
      expect(await matAdapter.loadPublic(key)).toBeNull()
      expect(await matAdapter.loadSecrets(key)).toBeNull()
    }
  })

  it('izvor ispita uvozi samo poslužiteljski adapter', () => {
    const importers = []
    for (const dir of ['app', 'components', 'lib', 'hooks']) {
      for (const entry of readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })) {
        if (!entry.isFile() || !/\.(js|jsx|ts|tsx|mjs)$/.test(entry.name)) continue
        const file = path.join(entry.parentPath, entry.name)
        if (/(?:from|import\()\s*['"][^'"]*simulator\/mat\/exam/.test(readFileSync(file, 'utf8'))) {
          importers.push(path.relative(ROOT, file).replaceAll('\\', '/'))
        }
      }
    }
    expect(importers).toEqual(['lib/exam-secrets/subjects/mat.js'])
  })
})
