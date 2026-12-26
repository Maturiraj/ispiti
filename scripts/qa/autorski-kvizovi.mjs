/**
 * Autorski kvizovi u skriptama (ADR-001, odjeljak 6a).
 *
 * Kviz u skripti namjerno nosi rješenje i ide u preglednik. Mape s popisa zato ne
 * ulaze u ratchet (sloj B), ali svaka datoteka u njima mora biti autorska: zadatak
 * ili razrada koji odgovaraju službenom ispitu ruše provjeru.
 *
 * Usporedba radi u testu, na poslužiteljskoj strani. Izvještaj navodi samo
 * datoteku i predmet, nikad tekst zadatka ni rješenje.
 */
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { AUTHOR_QUIZ_DIRS } from '../security/exam-secret-scan.mjs'
import { fingerprints, finder, normalize } from './provjeri-gotovu-aplikaciju.mjs'

const clean = text => normalize(String(text)).toLowerCase()

/** Kratko pitanje („Što je cezura?”) službeno je tek uz iste ponuđene odgovore. */
const withOptions = (question, options) => `${clean(question)}|${options.map(clean).sort().join('|')}`

function shortQuestions(items) {
  const out = new Set()
  const walk = value => {
    if (!value || typeof value !== 'object') return
    if (typeof value.q === 'string' && Array.isArray(value.opts)) out.add(withOptions(value.q, value.opts))
    Object.values(value).forEach(walk)
  }
  items.forEach(walk)
  return out
}

const STRING = /(["'`])((?:\\.|(?!\1)[^\\])*)\1/gs
const QUESTION = /\b(?:q|question|pitanje)["']?\s*:\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/gs
const OPTIONS = /["']?\b(?:opts|options|odgovori|o)["']?\s*:\s*\[([^\]]*)\]/s

/** Parovi pitanje i ponuđeni odgovori iz izvora poglavlja. */
export function quizQuestions(source) {
  return [...source.matchAll(QUESTION)].flatMap(match => {
    const options = OPTIONS.exec(source.slice(match.index + match[0].length, match.index + match[0].length + 1500))
    return options ? [withOptions(match[2], [...options[1].matchAll(STRING)].map(item => item[2]))] : []
  })
}

/** @returns {Promise<{checked: number, matches: {file: string, subject: string}[]}>} */
export async function scanAuthorQuizzes({ root, official, dirs = AUTHOR_QUIZ_DIRS }) {
  const subjects = Object.entries(official).map(([subject, items]) => {
    const { questions, secrets } = fingerprints(items)
    if (!questions.size) throw new Error(`${subject}: nema podataka za usporedbu`)
    return { subject, long: finder(new Set([...questions, ...secrets])), short: shortQuestions(items) }
  })
  const matches = []
  let checked = 0
  for (const dir of dirs) {
    if (!existsSync(path.join(root, dir))) continue
    for (const entry of await readdir(path.join(root, dir), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(js|jsx|ts|tsx|mjs|json)$/.test(entry.name)) continue
      checked += 1
      const file = path.join(entry.parentPath, entry.name)
      const source = await readFile(file, 'utf8')
      const text = normalize(source)
      const quiz = quizQuestions(source)
      for (const { subject, long, short } of subjects) {
        if (long(text) || quiz.some(question => short.has(question))) {
          matches.push({ file: path.relative(root, file).replaceAll('\\', '/'), subject })
        }
      }
    }
  }
  return { checked, matches }
}
