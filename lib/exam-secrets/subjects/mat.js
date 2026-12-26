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
import { scoreMatExam } from '@/lib/mat-grading'

export const SUBJECT = 'mat'

export const PUBLIC_QUESTION_FIELDS = Object.freeze([
  'id', 'type', 'topic', 'points', 'q', 'opts', 'context', 'formula', 'formulaLabel',
  'graphType', 'graphRange', 'img', 'figure',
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
 * Slike s petljom koja ne završava (greška u izvoru): iscrtavanje bi zaustavilo
 * poslužitelj, pa se ne pokreću. Unos se briše kad se izvor ispravi.
 */
export const UNRENDERABLE_FIGURES = new Set(['2017_ljeto_B__28.1', '2017_ljeto_B__28.2', '2017_ljeto_B__28.3'])

/**
 * Slike koje izvor vodi uz zadatak, a prikazuju ono što učenik treba nacrtati.
 * Pripadaju rješenju. Unos se briše kad se izvor ispravi (slika u `sol.svgFn`).
 */
export const SOLUTION_FIGURES = new Set([
  '2012_zima_B__24.1', '2012_zima_B__24.2', '2015_jesen_A__24.1', '2015_jesen_A__28.3', '2015_ljeto_B__27.3',
  '2016_jesen_A__20.2', '2016_jesen_A__28.3', '2016_ljeto_B__23.1', '2017_jesen_A__21.2', '2017_jesen_B__23.2',
  '2017_jesen_B__24.2', '2017_ljeto_A__19.2', '2017_ljeto_A__21.2', '2017_ljeto_B__23.1', '2017_ljeto_B__24.2',
  '2018_ljeto_A__22.2', '2018_ljeto_A__26.2', '2020_jesen_B__23.1', '2022_ljeto_A__33.2',
])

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
    const figure = SOLUTION_FIGURES.has(name) ? null : drawn
    if (svgFn) solution.svg = svg(svgFn, `${name} (rješenje)`)
    else if (drawn && !figure) solution.svg = drawn
    questions.push({
      ...pick(source, PUBLIC_QUESTION_FIELDS),
      id,
      img: !!figure,
      ...(figure && { figure }),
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
  publicFields: PUBLIC_QUESTION_FIELDS,
})
