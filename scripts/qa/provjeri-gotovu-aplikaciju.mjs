/**
 * Provjera gotove aplikacije (ADR-001): datoteke koje preglednik može preuzeti ne
 * smiju sadržavati ključ ni razradu službenog ispita.
 *
 * Pokreće se u sastavljenoj aplikaciji nakon `npm run build`:
 *   node scripts/qa/provjeri-gotovu-aplikaciju.mjs            pada ako ijedan predmet ima datoteku
 *   node scripts/qa/provjeri-gotovu-aplikaciju.mjs hrv eng    samo navedeni predmeti
 *   node scripts/qa/provjeri-gotovu-aplikaciju.mjs --json
 *
 * Pregledava .next/static, public/ i unaprijed iscrtane stranice (.next/server/app).
 * Datoteka se pripisuje predmetu na dva neovisna načina:
 *   1. sadrži tekst objašnjenja ili razrade tog predmeta (oblik zapisa nije bitan);
 *   2. sadrži zadatke tog predmeta zajedno s poljem točnog odgovora.
 * Kvizovi u skriptama nemaju službene zadatke ni njihovu razradu, pa ne ulaze.
 */
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const SUBJECTS = Object.freeze(['hrv', 'mat', 'eng', 'soc', 'bio'])
const DELIVERED = ['.next/static', '.next/server/app', 'public']
const TEXT_FILE = /\.(js|jsx|mjs|json|html|rsc|txt|map|svg|css|body)$/
/** Polja čiji tekst otkriva rješenje. */
const SECRET_FIELDS = new Set(['exp', 'why', 'steps', 'explanation', 'solution', 'context_sol', 'solFormula', 'ocjenaKljuc', 'rubric', 'rubricDetails', 'modelAnswer', 'transcript', 'distraktori'])
const QUESTION_FIELDS = new Set(['q', 'prompt'])
/** Kraći tekst nije pouzdan otisak. */
const MIN_TEXT = 32
/** Razrada zna biti samo opća formula ili pravilo, koje stoji i u skriptama. */
const MIN_SECRET = 48
const KEY_LENGTH = 16
const ANSWER_FIELD = /(?:\\?["'])?\bsol(?:\\?["'])?\s*:\s*\{\s*(?:\\?["'])?(?:cl|cls|ans|alt|pairs|ex|rubric)\b|(?:\\?["'])(?:correct|accepted|officialText)(?:\\?["'])\s*:/

/** Isti tekst bez obzira na navodnike, razmake i JS ili JSON zapis znakova. */
export function normalize(text) {
  return text
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[nrt]/g, ' ')
    .replace(/[\\"'`\s]+/g, '')
}

function strings(value, visit, secret = false) {
  if (typeof value === 'string') { if (secret) visit(value); return }
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) { for (const item of value) strings(item, visit, secret); return }
  for (const [key, item] of Object.entries(value)) strings(item, visit, secret || SECRET_FIELDS.has(key))
}

/** Otisci jednog predmeta: tekst rješenja i tekst zadatka. */
export function fingerprints(items) {
  const secrets = new Set()
  const questions = new Set()
  const add = (set, text, min) => {
    const clean = normalize(text)
    if (clean.length >= min) set.add(clean.slice(0, 80))
  }
  const walk = value => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) { value.forEach(walk); return }
    for (const [key, item] of Object.entries(value)) {
      if (QUESTION_FIELDS.has(key) && typeof item === 'string') add(questions, item, MIN_TEXT)
      else walk(item)
    }
  }
  for (const item of items) {
    strings(item, text => add(secrets, text, MIN_SECRET))
    walk(item)
  }
  // Rečenica koja je i dio zadatka ne otkriva ništa.
  for (const text of questions) secrets.delete(text)
  return { secrets, questions }
}

/** Traži mnogo otisaka u jednom prolazu: prvih KEY_LENGTH znakova vodi na kandidate. */
export function finder(set) {
  const byPrefix = new Map()
  for (const text of set) {
    const prefix = text.slice(0, KEY_LENGTH)
    if (!byPrefix.has(prefix)) byPrefix.set(prefix, [])
    byPrefix.get(prefix).push(text)
  }
  return text => {
    for (let i = 0; i + KEY_LENGTH <= text.length; i += 1) {
      const candidates = byPrefix.get(text.slice(i, i + KEY_LENGTH))
      if (candidates?.some(candidate => text.startsWith(candidate, i))) return true
    }
    return false
  }
}

async function jsonFiles(dir) {
  if (!existsSync(dir)) return []
  const names = (await readdir(dir)).filter(name => name.endsWith('.json'))
  return Promise.all(names.map(async name => JSON.parse(await readFile(path.join(dir, name), 'utf8'))))
}

/** Službeni ispiti predmeta, iz tajnog storea ili iz izvora koji još nije odvojen. */
export async function loadOfficial(subject, root) {
  const items = [
    ...await jsonFiles(path.join(root, 'lib/data', subject, 'secrets')),
    ...await jsonFiles(path.join(root, 'content', subject, 'exams')),
  ]
  const load = file => import(pathToFileURL(path.join(root, file)).href)
  if (subject === 'hrv') {
    const data = 'app/discere/hrvatski/simulator/data'
    const { EXAMS, ESEJI, SAZECI } = await load(`${data}/exams/index.js`)
    const { EXP_DISTRAKTORI } = await load(`${data}/distraktoriData.js`)
    items.push(EXAMS, ESEJI, SAZECI, { distraktori: EXP_DISTRAKTORI })
  }
  if (subject === 'mat') {
    const dir = 'content/simulator/mat/exams'
    for (const name of (await readdir(path.join(root, dir))).filter(file => file.endsWith('.mjs'))) {
      items.push((await load(`${dir}/${name}`)).qs)
    }
  }
  return items
}

async function* deliveredFiles(root) {
  for (const dir of DELIVERED) {
    const base = path.join(root, dir)
    if (!existsSync(base)) continue
    for (const entry of await readdir(base, { recursive: true, withFileTypes: true })) {
      // U .next/server/app su i poslužiteljski moduli; preglednik dobiva samo iscrtane stranice.
      const delivered = dir === '.next/server/app' ? /\.(html|rsc|body)$/ : TEXT_FILE
      if (entry.isFile() && delivered.test(entry.name)) yield path.join(entry.parentPath, entry.name)
    }
  }
}

/** @returns {Promise<{checked: number, files: Record<string, string[]>}>} */
export async function scanDelivered({ root, official }) {
  const subjects = Object.entries(official).map(([subject, items]) => {
    const prints = fingerprints(items)
    if (!prints.questions.size || !prints.secrets.size) throw new Error(`${subject}: nema podataka za usporedbu`)
    return { subject, hasSecret: finder(prints.secrets), hasQuestion: finder(prints.questions) }
  })
  const files = Object.fromEntries(subjects.map(({ subject }) => [subject, []]))
  let checked = 0
  for await (const file of deliveredFiles(root)) {
    checked += 1
    const raw = await readFile(file, 'utf8')
    const text = normalize(raw)
    const hasAnswers = ANSWER_FIELD.test(raw)
    for (const { subject, hasSecret, hasQuestion } of subjects) {
      if (hasSecret(text) || (hasAnswers && hasQuestion(text))) files[subject].push(path.relative(root, file).replaceAll('\\', '/'))
    }
  }
  return { checked, files }
}

async function main() {
  const args = process.argv.slice(2)
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
  if (!existsSync(path.join(root, '.next/static'))) throw new Error('Prvo pokreni npm run build.')
  const chosen = args.filter(arg => !arg.startsWith('--'))
  const unknown = chosen.filter(subject => !SUBJECTS.includes(subject))
  if (unknown.length) throw new Error(`Nepoznat predmet: ${unknown.join(', ')}`)
  const official = {}
  for (const subject of chosen.length ? chosen : SUBJECTS) official[subject] = await loadOfficial(subject, root)
  const { checked, files } = await scanDelivered({ root, official })
  if (args.includes('--json')) console.log(JSON.stringify({ checked, files }, null, 2))
  else {
    console.log(`Pregledano datoteka: ${checked}`)
    for (const [subject, list] of Object.entries(files)) console.log(`${subject}: ${list.length}`)
  }
  if (Object.values(files).some(list => list.length)) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(`provjera gotove aplikacije: ${error.message}`); process.exitCode = 2 })
}
