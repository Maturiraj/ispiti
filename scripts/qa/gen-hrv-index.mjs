/**
 * Javni podaci hrvatskog simulatora (ADR-001), izvedeni iz izvora `data/exams/index.js`:
 *   data/simulatorIndex.json  konstante, popis ispita, eseja i sažetaka (bez zadataka)
 *   data/esejiTekstovi.json   polazni tekstovi i smjernice eseja i sažetaka (bez ključa)
 *
 *   node scripts/qa/gen-hrv-index.mjs          zapiši
 *   node scripts/qa/gen-hrv-index.mjs --check  izlaz 1 kad datoteke nisu usklađene
 *
 * Polja se biraju popisom dopuštenih, pa novo polje s ključem ne ulazi samo od sebe.
 */
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { getRok, rokEseja } from '../../app/discere/hrvatski/simulator/data/rokovi.js'

export const DATA_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'app/discere/hrvatski/simulator/data',
)

const EXAM_FIELDS = ['key', 'year', 'season', 'razina', 'jedinstven', 'label', 'pravi']
const ESEJ_FIELDS = ['key', 'year', 'season', 'razina', 'jedinstven', 'label', 'naslov', 'trajanje', 'minRijeci', 'maxRijeci']
const SAZETAK_FIELDS = ['key', 'year', 'season', 'label', 'trajanje', 'minRijeci', 'maxRijeci', 'tekstNaslov']

const pick = (source, fields) => Object.fromEntries(
  fields.filter(field => source[field] !== undefined).map(field => [field, source[field]]),
)
const mapValues = (map, fn) => Object.fromEntries(Object.entries(map).map(([key, value]) => [key, fn(value)]))

/** Trajanje i broj riječi vode se po roku, u rokovi.json. */
function withRok(entry, part) {
  const rok = getRok(rokEseja(entry))?.[part]
  if (!rok) throw new Error(`rokovi.json nema podatke: ${entry.key} (${part})`)
  return { ...entry, trajanje: rok.trajanjeMin, minRijeci: rok.minRijeci, maxRijeci: rok.maxRijeci }
}

function examEntry(exam) {
  const topics = {}
  for (const q of exam.qs) if (q.topic) topics[q.topic] = (topics[q.topic] || 0) + 1
  return { ...pick(exam, EXAM_FIELDS), qCount: exam.qs.length, topics }
}

export function buildPublicData({ TLBL, XP_LEVELS, LEVEL_NAMES, TOPIC_LABELS, TOPIC_GROUPS, EXAMS, SAZECI, ESEJI }) {
  return {
    'simulatorIndex.json': {
      TLBL, XP_LEVELS, LEVEL_NAMES, TOPIC_LABELS, TOPIC_GROUPS,
      EXAMS: mapValues(EXAMS, examEntry),
      ESEJI: mapValues(ESEJI, esej => pick(withRok(esej, 'esej'), ESEJ_FIELDS)),
      SAZECI: mapValues(SAZECI, sazetak => pick(withRok(sazetak, 'sazetak'), SAZETAK_FIELDS)),
    },
    'esejiTekstovi.json': {
      ESEJI: mapValues(ESEJI, esej => pick(withRok(esej, 'esej'), [...ESEJ_FIELDS, 'polaznoP', 'tekstovi', 'smjernice'])),
      SAZECI: mapValues(SAZECI, sazetak => pick(withRok(sazetak, 'sazetak'), [...SAZETAK_FIELDS, 'tekst', 'smjernice'])),
    },
  }
}

export const serialize = value => `${JSON.stringify(value, null, 1)}\n`

async function main() {
  const source = await import(pathToFileURL(path.join(DATA_DIR, 'exams/index.js')).href)
  for (const [name, value] of Object.entries(buildPublicData(source))) {
    const file = path.join(DATA_DIR, name)
    const next = serialize(value)
    const current = await readFile(file, 'utf8').catch(() => null)
    if (current === next) continue
    if (process.argv.includes('--check')) {
      console.error(`${name} nije usklađen s izvorom. Pokreni: node scripts/qa/gen-hrv-index.mjs`)
      process.exitCode = 1
    } else {
      await writeFile(file, next)
      console.log(`${name}: ${next.length} znakova`)
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
