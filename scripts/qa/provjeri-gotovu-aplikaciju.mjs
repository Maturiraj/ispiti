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
 * Datoteka se pripisuje predmetu na tri neovisna načina:
 *   1. sadrži tekst objašnjenja ili razrade tog predmeta (oblik zapisa nije bitan);
 *   2. sadrži niz točnih odgovora nekog ispita, i bez ijednog zadatka;
 *   3. sadrži zadatke tog predmeta zajedno s poljem točnog odgovora.
 * Kvizovi u skriptama nemaju službene zadatke ni njihovu razradu, pa ne ulaze.
 * Datoteka nepoznate vrste ruši provjeru, da ništa ne prođe nepregledano.
 *
 * Ne vidi stranice i odgovore ruta koji nastaju na zahtjev; njih pokrivaju testovi ruta.
 */
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const SUBJECTS = Object.freeze(['hrv', 'mat', 'eng', 'soc', 'bio'])
const DELIVERED = ['.next/static', '.next/server/app', 'public']
/** Binarne vrste bez teksta. Sve ostalo se čita kao tekst. */
const BINARY = /\.(png|jpe?g|webp|avif|gif|ico|woff2?|ttf|otf|eot|mp3|m4a|ogg|wav|mp4|webm)(\.body)?$/i
/** Vrste čiji sadržaj ova provjera ne može pročitati. */
const UNREADABLE = /\.(pdf|docx?|xlsx?|pptx?|zip|gz|br|7z|rar|tar|wasm|db|sqlite)$/i
/** Polja čiji tekst otkriva rješenje. */
const SECRET_FIELDS = new Set(['exp', 'why', 'steps', 'explanation', 'solution', 'context_sol', 'solFormula', 'ocjenaKljuc', 'rubric', 'rubricDetails', 'modelAnswer', 'transcript', 'distraktori'])
const QUESTION_FIELDS = new Set(['q', 'prompt'])
/** Kraći tekst nije pouzdan otisak. */
const MIN_TEXT = 32
/** Razrada zna biti samo opća formula ili pravilo, koje stoji i u skriptama. */
const MIN_SECRET = 48
const KEY_LENGTH = 16
/** Polje točnog odgovora u normaliziranom tekstu (bez navodnika i razmaka). */
const ANSWER_FIELD = /(?:^|[{,[])(?:(?:sol|answer|solution):(?:\{[^{}]{0,120}?(?:cl|cls|ans|alt|pairs|ex|rubric|correct|accepted|officialText|order):|[A-Fa-f](?=[,}\]]))|(?:cl|correct|accepted|officialText):(?:\[|[A-Fa-f](?=[,}\]])|\w))/
/** Koliko uzastopnih točnih odgovora čini otisak ispita. */
const KEY_RUN = 10

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** Isti tekst bez obzira na navodnike, razmake te JS, JSON (i višestruki) ili HTML zapis znakova. */
export function normalize(text) {
  let out = text
  for (let i = 0; i < 4 && /\\/.test(out); i += 1) {
    out = out
      .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (all, hex) => parseInt(hex, 16) <= 0x10ffff ? String.fromCodePoint(parseInt(hex, 16)) : all)
      .replace(/\\(\\|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|[nrt])/g, (_, all, u, x) =>
        all === '\\' ? '\\' : u || x ? String.fromCharCode(parseInt(u ?? x, 16)) : ' ')
      .replace(/\\(["'`/])/g, '$1')
  }
  return out
    .replace(/&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos|nbsp));/g, (all, hex, dec, name) => {
      const code = hex ? parseInt(hex, 16) : Number(dec)
      return name ? ENTITIES[name] : code <= 0x10ffff ? String.fromCodePoint(code) : all
    })
    .replace(/[\\"'`\s]+/g, '')
}

function strings(value, visit, secret = false) {
  if (typeof value === 'string') { if (secret) visit(value); return }
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) { for (const item of value) strings(item, visit, secret); return }
  for (const [key, item] of Object.entries(value)) strings(item, visit, secret || SECRET_FIELDS.has(key))
}

/** Nizovi točnih slova po ispitu, u obliku mape (1:A,2:C) i popisa (A,C). */
function keyRuns(items) {
  const runs = new Set()
  const addRuns = entries => {
    for (let i = 0; i + KEY_RUN <= entries.length; i += 1) {
      const part = entries.slice(i, i + KEY_RUN)
      const letters = part.map(([, letter]) => letter)
      // Jednolik niz nije ključ nego popunjeni obrazac.
      if (new Set(letters).size < 3) continue
      runs.add(normalize(part.map(([id, letter]) => `${id}:${letter}`).join(',')))
      runs.add(letters.join(','))
    }
  }
  const letterOf = value => typeof value?.sol?.cl === 'string' && /^[A-F]$/.test(value.sol.cl) ? value.sol.cl : null
  const walk = value => {
    if (!value || typeof value !== 'object') return
    const entries = (Array.isArray(value) ? value.map(item => [item?.id, item]) : Object.entries(value))
      .map(([id, item]) => [id, letterOf(item)]).filter(([, letter]) => letter)
    if (entries.length) addRuns(entries)
    Object.values(value).forEach(walk)
  }
  items.forEach(walk)
  return runs
}

/** Otisci jednog predmeta: tekst rješenja, nizovi odgovora i tekst zadatka. */
export function fingerprints(items) {
  const secrets = new Set()
  const questions = new Set()
  const open = []
  const walk = value => {
    if (typeof value === 'string') { open.push(normalize(value)); return }
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) { value.forEach(walk); return }
    for (const [key, item] of Object.entries(value)) {
      if (SECRET_FIELDS.has(key) || key === 'sol' || key === 'answer') continue
      if (QUESTION_FIELDS.has(key) && typeof item === 'string') {
        const clean = normalize(item)
        if (clean.length >= MIN_TEXT) questions.add(clean.slice(0, 80))
      }
      walk(item)
    }
  }
  for (const item of items) {
    walk(item)
    strings(item, text => {
      const clean = normalize(text)
      if (clean.length < MIN_SECRET) return
      // Početak i kraj: objašnjenje često počinje navodom iz polaznog teksta.
      secrets.add(clean.slice(0, 80))
      secrets.add(clean.slice(-80))
    })
  }
  // Rečenica koja stoji i u javnom dijelu ispita ne otkriva ništa.
  const isOpen = finder(secrets, true)
  for (const text of open) for (const found of isOpen(text)) secrets.delete(found)
  for (const run of keyRuns(items)) secrets.add(run)
  return { secrets, questions }
}

/** Traži mnogo otisaka u jednom prolazu: prvih KEY_LENGTH znakova vodi na kandidate. */
export function finder(set, all = false) {
  const byPrefix = new Map()
  for (const text of set) {
    const prefix = text.slice(0, KEY_LENGTH)
    if (!byPrefix.has(prefix)) byPrefix.set(prefix, [])
    byPrefix.get(prefix).push(text)
  }
  return text => {
    const found = []
    for (let i = 0; i + KEY_LENGTH <= text.length; i += 1) {
      const candidates = byPrefix.get(text.slice(i, i + KEY_LENGTH))
      if (!candidates) continue
      const hits = candidates.filter(candidate => text.startsWith(candidate, i))
      if (hits.length && !all) return true
      found.push(...hits)
    }
    return all ? found : false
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
      if (!entry.isFile() || BINARY.test(entry.name)) continue
      if (dir === '.next/server/app' && !/\.(html|rsc|body)$/.test(entry.name)) continue
      yield path.join(entry.parentPath, entry.name)
    }
  }
}

/** @returns {Promise<{checked: number, files: Record<string, string[]>, unreadable: string[]}>} */
export async function scanDelivered({ root, official }) {
  const subjects = Object.entries(official).map(([subject, items]) => {
    const prints = fingerprints(items)
    if (!prints.questions.size || !prints.secrets.size) throw new Error(`${subject}: nema podataka za usporedbu`)
    return { subject, hasSecret: finder(prints.secrets), hasQuestion: finder(prints.questions) }
  })
  const files = Object.fromEntries(subjects.map(({ subject }) => [subject, []]))
  const unreadable = []
  let checked = 0
  for await (const file of deliveredFiles(root)) {
    checked += 1
    const name = path.relative(root, file).replaceAll('\\', '/')
    const raw = await readFile(file, 'utf8')
    if (UNREADABLE.test(file) || raw.slice(0, 4096).includes('\0')) { unreadable.push(name); continue }
    const text = normalize(raw)
    const hasAnswers = ANSWER_FIELD.test(text)
    for (const { subject, hasSecret, hasQuestion } of subjects) {
      if (hasSecret(text) || (hasAnswers && hasQuestion(text))) files[subject].push(name)
    }
  }
  return { checked, files, unreadable }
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
  const { checked, files, unreadable } = await scanDelivered({ root, official })
  if (args.includes('--json')) console.log(JSON.stringify({ checked, files, unreadable }, null, 2))
  else {
    console.log(`Pregledano datoteka: ${checked}`)
    for (const [subject, list] of Object.entries(files)) console.log(`${subject}: ${list.length}`)
    if (unreadable.length) console.log(`Ne može se pročitati: ${unreadable.join(', ')}`)
  }
  if (unreadable.length || Object.values(files).some(list => list.length)) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(`provjera gotove aplikacije: ${error.message}`); process.exitCode = 2 })
}
