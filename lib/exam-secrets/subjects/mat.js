import 'server-only' // @exam-secret
// lib/exam-secrets/subjects/mat.js
// ─────────────────────────────────────────────────────────────────────────────
// ADR-001 — adapter matematike za zajedničke rute
//   GET  /api/sim/mat/exam/<examKey>
//   POST /api/sim/mat/grade
//
// Izvor je content/simulator/mat/exams/<examKey>.mjs. Uvozi ga samo ovaj modul,
// dinamički, i razdvaja na javna pitanja i tajne pri prvom čitanju. Slike su u
// izvoru React komponente, a ruta vraća JSON, pa se iscrtavaju u SVG tekst:
// slika zadatka je javna (`figure`), slika rješenja je tajna (`sol.svg`).
//
// Ocjenjuje lib/mat-grading.ts, isti modul kojim preglednik ocjenjuje uvezene ispite.
import { createElement } from 'react'
import matIndex from '@/content/simulator/mat/index.json'
import { examLoaders } from '@/content/simulator/mat/exam-loaders'
import { allowedExamKeys as allowedKeysForTier } from '@/lib/discere-access'
import { mergeSecrets } from '@/lib/exam-secrets'
import { MISMATCHED_FIGURES, neutralFigure, SOLUTION_FIGURES, UNRENDERABLE_FIGURES } from './mat-figures'
import { scoreMatExam } from '@/lib/mat-grading'

export const SUBJECT = 'mat'

export const PUBLIC_QUESTION_FIELDS = Object.freeze([
  'id', 'type', 'topic', 'points', 'q', 'opts', 'context', 'formula', 'formulaLabel',
  'graphType', 'graphRange', 'img', 'figure', 'figureMissing',
])

/** Tajna polja koja sučelje prikazuje. Ostala tajna polja izvora ne izlaze iz modula. */
const SECRET_QUESTION_FIELDS = Object.freeze(['sol', 'steps', 'why', 'exp', 'warn', 'graphRef'])

const META = new Map(matIndex.exams.map((row) => [row.key, {
  year: row.year,
  season: row.season,
  razina: row.razina,
  razinaCode: row.razina,
  label: row.label,
  fullLabel: `${row.year}  -  ${row.label}`,
  durationSec: row.durationSec,
}]))

/**
 * Dio slika iz 2015. koristi brojač React ključeva koji u izvoru nije deklariran.
 * Isto rješenje ima scripts/mat-render-figures.mjs. Vrijednost ne ulazi u SVG.
 */
let counter = 0
const nextKey = () => `k${++counter}`
Object.assign(globalThis, { _s15jk: 0, _s15jak: 0, _uid15j: nextKey, _uid15ja: nextKey })

const MAX_CACHED_EXAMS = 24
/** examKey → Promise<{ public, secrets }> */
const cache = new Map()

const pick = (source, fields) => Object.fromEntries(
  fields.filter((field) => source[field] !== undefined).map((field) => [field, source[field]]),
)

async function readExam(examKey) {
  // Dinamički: Next ne dopušta statički uvoz react-dom/server iz rute.
  const [{ qs, qImages }, { renderToStaticMarkup }] = await Promise.all([
    examLoaders[examKey](), import('react-dom/server'),
  ])
  // Jedna neispravna slika ne smije onemogućiti cijeli ispit.
  const svg = (Figure, name) => {
    if (UNRENDERABLE_FIGURES.has(name)) return null
    try {
      return renderToStaticMarkup(createElement(Figure))
    } catch (error) {
      console.error(`[exam-secrets/mat] slika ${name} nije iscrtana.`, error)
      return null
    }
  }
  const questions = []
  const secrets = {}
  for (const source of qs) {
    if (source._META) continue
    // Rute primaju samo tekstualne oznake; preglednik vraća izvorni oblik iz sažetka.
    const id = String(source.id)
    const name = `${examKey}__${id.replace(/,/g, '.')}`
    const Figure = source.img ? qImages?.[name] : null
    const { svgFn, ...solution } = source.sol ?? {}
    const drawn = Figure ? svg(Figure, name) : null
    const solutionOnly = SOLUTION_FIGURES.has(name)
    const mismatched = MISMATCHED_FIGURES.has(name)
    const figure = drawn && !solutionOnly && !mismatched ? neutralFigure(name, drawn) : null
    if (svgFn) solution.svg = svg(svgFn, `${name} (rješenje)`)
    else if (drawn && !mismatched && figure !== drawn) solution.svg = drawn
    questions.push({
      ...pick(source, PUBLIC_QUESTION_FIELDS),
      id,
      img: !!figure,
      ...(figure && { figure }),
      ...(source.img && !figure && !solutionOnly && { figureMissing: true }),
    })
    secrets[id] = pick(source, SECRET_QUESTION_FIELDS)
    secrets[id].sol = solution
  }
  return { public: { key: examKey, meta: META.get(examKey), texts: {}, qs: questions }, secrets }
}

function loadExam(examKey) {
  if (!META.has(examKey) || !Object.hasOwn(examLoaders, examKey)) return Promise.resolve(null)
  const cached = cache.get(examKey)
  if (cached) return cached
  const pending = readExam(examKey).catch((error) => {
    cache.delete(examKey)
    throw error
  })
  if (cache.size >= MAX_CACHED_EXAMS) cache.delete(cache.keys().next().value)
  cache.set(examKey, pending)
  return pending
}

export async function loadPublic(examKey) {
  return (await loadExam(examKey))?.public ?? null
}

export async function loadMatSecrets(examKey) {
  return (await loadExam(examKey))?.secrets ?? null
}

export function allowedExamKeys(tier) {
  return allowedKeysForTier(tier === 'starter' ? 'standard' : tier, SUBJECT)
}

export function score(qs, secrets, answers) {
  return scoreMatExam(qs.map((question) => mergeSecrets(question, secrets)), answers)
}

export const matAdapter = Object.freeze({
  loadPublic,
  loadSecrets: loadMatSecrets,
  allowedExamKeys,
  score,
  // Prikazuje se zapis iz ključa, a ne popis svih priznatih zapisa.
  preferAnswer: true,
  publicFields: PUBLIC_QUESTION_FIELDS,
})
