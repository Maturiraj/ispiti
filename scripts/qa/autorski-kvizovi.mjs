/**
 * Autorski kvizovi u skriptama (ADR-001, odjeljak 6a).
 *
 * Kviz u skripti namjerno nosi rješenje i ide u preglednik. Dijelovi koje je predmet
 * označio kao autorske zato ne ulaze u dopušteni broj ispitnih ključeva, ali se svaka
 * njihova datoteka ovdje uspoređuje sa službenim ispitima iz aplikacije. Oznaka ne
 * pomaže prenesenom zadatku: službeno pitanje, razrada ili niz odgovora ruše provjeru.
 *
 * Usporedba radi u testu, na poslužiteljskoj strani. Izvještaj navodi samo
 * datoteku i predmet, nikad tekst zadatka ni rješenje.
 *
 * Ne prepoznaje prepričan zadatak ni zadatak predmeta čiji ispiti nisu u aplikaciji.
 */
import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadAuthorScopes, SCAN_EXTENSIONS } from '../security/exam-secret-scan.mjs'

const QUESTION_FIELDS = new Set(['q', 'prompt'])
const SECRET_FIELDS = new Set(['exp', 'why', 'steps', 'explanation', 'solution', 'context_sol', 'solFormula', 'ocjenaKljuc', 'rubric', 'rubricDetails', 'modelAnswer', 'transcript', 'distraktori'])
/** Kraći tekst sam po sebi nije pouzdan otisak. */
const MIN_QUESTION = 32
const MIN_SECRET = 48
const PRINT = 60
const PREFIX = 16
/** Koliko daleko od kratkog pitanja smiju stajati njegovi odgovori. */
const NEAR = 600
/** Toliko uzastopnih točnih slova čini otisak ključa. */
const KEY_RUN = 12

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** Isti tekst bez obzira na zapis znakova, oznake HTML-a, velika slova, razmake i interpunkciju. */
export function canonical(text) {
  let out = text
  for (let i = 0; i < 4 && out.includes('\\'); i += 1) {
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
    .replace(/<\/?[a-z][^<>]{0,300}>/gi, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\u2212\u2013\u2014]/g, '-')
    // Računski znakovi ostaju: x+2 i x-2 nisu isti zadatak.
    .replace(/[^\p{L}\p{N}+\-=<>^/*%√]+/gu, '')
}

/** Početak, sredina i kraj, da promjena na jednom mjestu ne sakrije ostatak. */
function prints(text) {
  if (text.length < 2 * PRINT) return [text]
  const middle = Math.floor((text.length - PRINT) / 2)
  return [text.slice(0, PRINT), text.slice(middle, middle + PRINT), text.slice(-PRINT)]
}

/** Traži mnogo otisaka u jednom prolazu: prvih PREFIX znakova vodi na kandidate. */
function finder(set) {
  const byPrefix = new Map()
  for (const text of set) {
    const prefix = text.slice(0, PREFIX)
    byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), text])
  }
  return text => {
    const found = new Set()
    for (let i = 0; i + PREFIX <= text.length; i += 1) {
      for (const candidate of byPrefix.get(text.slice(i, i + PREFIX)) ?? []) {
        if (text.startsWith(candidate, i)) found.add(candidate)
      }
    }
    return found
  }
}

const optionText = option => canonical(typeof option === 'string' ? option : String(option?.text ?? option?.t ?? ''))

function leaves(value, visit) {
  if (typeof value === 'string') visit(value)
  else if (value && typeof value === 'object') Object.values(value).forEach(item => leaves(item, visit))
}

/** Otvoreni odgovori kratkog zadatka bez ponuđenih odgovora. */
function answersOf(item) {
  const out = new Set()
  for (const value of [item.sol?.ans, item.sol?.alt, item.answer?.accepted, item.answer?.officialText]) {
    leaves(value, text => { if (canonical(text).length >= 3) out.add(canonical(text)) })
  }
  return [...out]
}

const letterOf = item => {
  const value = item?.sol?.cl ?? (Array.isArray(item?.answer?.correct) && item.answer.correct.length === 1 ? item.answer.correct[0] : null)
  return typeof value === 'string' && /^[A-F]$/.test(value) ? value : ''
}

/** Uspoređuje jedan predmet: vraća provjeru koja za tekst datoteke kaže je li u njemu službeni sadržaj. */
export function matcher(exams) {
  const long = new Set()
  const secrets = []
  const open = new Set()
  const short = []
  const keys = []
  const walk = (value, secret) => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) {
      const letters = value.map(letterOf).join('')
      if (letters.length >= KEY_RUN) keys.push(letters)
    }
    for (const [key, item] of Object.entries(value)) {
      if (secret || SECRET_FIELDS.has(key)) {
        if (typeof item === 'string') {
          const text = canonical(item)
          if (text.length >= MIN_SECRET) secrets.push(prints(text))
        } else walk(item, true)
        continue
      }
      if (QUESTION_FIELDS.has(key) && typeof item === 'string') {
        const text = canonical(item)
        if (text.length >= MIN_QUESTION) prints(text).forEach(part => long.add(part))
        else if (text.length >= 4) {
          const options = (value.opts ?? value.options ?? []).map(optionText).filter(Boolean)
          const answers = options.length ? [] : answersOf(value)
          if (options.length || answers.length) short.push({ text, options, answers })
        }
      } else if (typeof item === 'string') open.add(canonical(item))
      else walk(item, false)
    }
  }
  walk(exams, false)
  // Razrada često počinje općim pravilom ili naslovom djela, koji stoje i u skriptama.
  // Zato se broji tek kad se poklapaju bar dva njezina dijela.
  const find = finder(new Set([...long, ...secrets.flat()]))
  const shared = new Set()
  // Tekst koji stoji i u polaznom tekstu ispita (npr. navod iz djela) nije otisak zadatka.
  for (const text of open) for (const part of find(text)) shared.add(part)
  const own = parts => parts.filter(part => !shared.has(part))
  const questions = new Set(own([...long]))
  const solutions = secrets.map(own).filter(parts => parts.length)
  const runs = new Set(keys.flatMap(key => Array.from({ length: key.length - KEY_RUN + 1 }, (_, i) => key.slice(i, i + KEY_RUN))))

  const near = (text, { text: question, options, answers }) => {
    for (let at = text.indexOf(question); at !== -1; at = text.indexOf(question, at + 1)) {
      const around = text.slice(Math.max(0, at - NEAR), at + question.length + NEAR)
      const rest = around.replace(question, ' ')
      if (options.length ? options.every(option => rest.includes(option)) : answers.some(answer => rest.includes(answer))) return true
    }
    return false
  }
  return {
    size: questions.size + short.length,
    matches(source) {
      const text = canonical(source)
      const found = find(text)
      if ([...found].some(part => questions.has(part))) return true
      if (solutions.some(parts => parts.filter(part => found.has(part)).length >= Math.min(2, parts.length))) return true
      if (short.some(item => near(text, item))) return true
      const letters = [...source.matchAll(/["'`]([A-F])["'`]/g)].map(match => match[1]).join('')
      const joined = [letters, ...source.match(/[A-F]{12,}/g) ?? []]
      return joined.some(run => Array.from({ length: Math.max(0, run.length - KEY_RUN + 1) }, (_, i) => run.slice(i, i + KEY_RUN)).some(part => runs.has(part)))
    },
  }
}

const readJson = async file => JSON.parse(await readFile(file, 'utf8'))
const listJson = async dir => existsSync(dir) ? (await readdir(dir)).filter(name => name.endsWith('.json')) : []

/** Zadatku pridružuje njegov tajni dio, i podzadacima. */
function withSecret(question, secret) {
  if (!secret || typeof secret !== 'object') return question
  const joined = { ...question, ...secret }
  for (const [key, value] of Object.entries(question)) {
    if (Array.isArray(value) && value.some(item => item?.id && secret[item.id])) {
      joined[key] = value.map(item => item?.id ? withSecret(item, secret[item.id]) : item)
    }
  }
  return joined
}

/** Predmeti čiji su službeni ispiti u aplikaciji. Novi uvoz ulazi sam, bez izmjene popisa. */
export async function officialSubjects(root) {
  const dirs = existsSync(path.join(root, 'content')) ? await readdir(path.join(root, 'content')) : []
  const imported = []
  for (const dir of dirs) if ((await listJson(path.join(root, 'content', dir, 'exams'))).length) imported.push(dir)
  return [...new Set(['hrv', 'mat', ...imported])].sort()
}

/** Službeni ispiti predmeta, s rješenjima. */
export async function loadOfficial(subject, root) {
  const load = file => import(pathToFileURL(path.join(root, file)).href)
  if (subject === 'hrv') {
    const data = 'app/discere/hrvatski/simulator/data'
    const { EXAMS, ESEJI, SAZECI } = await load(`${data}/exams/index.js`)
    const { EXP_DISTRAKTORI } = await load(`${data}/distraktoriData.js`)
    return [EXAMS, ESEJI, SAZECI, { distraktori: EXP_DISTRAKTORI }]
  }
  if (subject === 'mat') {
    const dir = 'content/simulator/mat/exams'
    const names = (await readdir(path.join(root, dir))).filter(name => name.endsWith('.mjs'))
    return Promise.all(names.map(async name => (await load(`${dir}/${name}`)).qs))
  }
  const dir = path.join(root, 'content', subject, 'exams')
  const secrets = path.join(root, 'lib/data', subject, 'secrets')
  return Promise.all((await listJson(dir)).map(async name => {
    const exam = await readJson(path.join(dir, name))
    const secret = await readJson(path.join(secrets, name))
    return { ...exam, qs: exam.qs.map(question => withSecret(question, secret[question.id])) }
  }))
}

async function filesIn(root, scope) {
  const base = path.join(root, scope)
  if ((await stat(base)).isFile()) return [scope]
  return (await readdir(base, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile())
    .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
}

/**
 * @param {{ root: string, official: Record<string, unknown[]>, scopes?: string[] }} options
 * @returns {Promise<{checked: number, matches: {file: string, subject: string}[]}>}
 */
export async function scanAuthorQuizzes({ root, official, scopes }) {
  const subjects = Object.entries(official).map(([subject, exams]) => {
    const check = matcher(exams)
    if (!check.size) throw new Error(`${subject}: nema podataka za usporedbu`)
    return { subject, check }
  })
  const files = new Set()
  for (const scope of scopes ?? await loadAuthorScopes(root)) for (const file of await filesIn(root, scope)) files.add(file)
  const matches = []
  let checked = 0
  for (const file of [...files].sort()) {
    // Iste vrste datoteka koje broji sloj B, pa ništa izuzeto ne ostaje neuspoređeno.
    if (!SCAN_EXTENSIONS.includes(path.extname(file))) continue
    checked += 1
    const source = await readFile(path.join(root, file), 'utf8')
    for (const { subject, check } of subjects) if (check.matches(source)) matches.push({ file, subject })
  }
  return { checked, matches }
}
