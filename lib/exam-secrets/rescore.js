import 'server-only' // @exam-secret
// Ponovni izračun spremljenih rezultata nakon ispravka ključa (ADR-001, odjeljak 5).
// Samo računa: upis traži migraciju i zasebno odobrenje.
import { createHash } from 'node:crypto'
import { awardedIds, withAwarded } from './awarded'
import { stripQuestions } from './index'
import { getAdapter } from './registry'

const FIELDS = ['pct', 'grade', 'correct', 'total']

async function loadScorer(subject, examKey) {
  const adapter = getAdapter(subject)
  const exam = await adapter?.loadPublic(examKey)
  const secrets = exam && await adapter.loadSecrets(examKey)
  if (!secrets) return null
  const qs = stripQuestions(exam.qs, adapter.publicFields)
  return {
    // Mijenja se kad se promijeni zadatak, ključ, odluka o bodu svima ili bodovi roka.
    version: createHash('sha256').update(JSON.stringify([
      qs.map(({ id, type }) => [id, type, secrets[id]?.sol ?? null]),
      awardedIds(subject, examKey), exam.meta?.rok ?? null,
    ])).digest('hex').slice(0, 16),
    score: answers => adapter.score(qs, secrets, withAwarded(subject, examKey, secrets, answers), exam.meta),
  }
}

/** Verzija ključa i bodovanja roka, ili null kad ispita nema. */
export async function examVersion(subject, examKey) {
  return (await loadScorer(subject, examKey))?.version ?? null
}

/**
 * @param {Array<{id: string, subject: string, exam_key: string, answers: object, pct: number, grade: *, correct: number, total: number}>} rows
 * @returns {Promise<{checked: number, skipped: string[], changes: {id: string, version: string, before: object, after: object}[]}>}
 */
export async function planRescore(rows) {
  const scorers = new Map()
  const changes = []
  const skipped = []
  for (const row of rows) {
    const key = `${row.subject}|${row.exam_key}`
    if (!scorers.has(key)) scorers.set(key, await loadScorer(row.subject, row.exam_key))
    const scorer = scorers.get(key)
    // Bez ispita ili spremljenih odgovora nema iz čega računati; rezultat ostaje kakav jest.
    if (!scorer || !row.answers || typeof row.answers !== 'object' || Array.isArray(row.answers)) {
      skipped.push(row.id)
      continue
    }
    const result = await scorer.score(row.answers)
    const after = { pct: result.pct, grade: result.grade, correct: result.cor, total: result.total }
    const same = FIELDS.every(field => String(row[field] ?? '') === String(after[field] ?? ''))
    if (same) continue
    changes.push({ id: row.id, version: scorer.version, before: Object.fromEntries(FIELDS.map(field => [field, row[field] ?? null])), after })
  }
  return { checked: rows.length - skipped.length, skipped, changes }
}
