import 'server-only' // @exam-secret
// ADR-001 — adapter hrvatskog jezika za zajedničke rute /api/sim/hrv/….
//
// Izvor istine ostaje app/discere/hrvatski/simulator/data/exams/index.js. Uvozi se tek
// na zahtjev i samo na poslužitelju, pa nema druge kopije sadržaja koju treba usklađivati.
import { calcXpGain, getBodovi, scoreExam } from '@/app/discere/hrvatski/simulator/utils/scoring.js'
import { FREE_PRACTICE_EXAMS } from '@/lib/exam-secrets/free-policy'
import { mergeSecrets } from '@/lib/exam-secrets'
import { blockFor, structureFor, rokEseja } from '@/app/discere/hrvatski/simulator/data/rokovi.js'
import index from '@/app/discere/hrvatski/simulator/data/simulatorIndex.json'

export const SUBJECT = 'hrv'

/** Polja zadatka koja smiju u preglednik. */
export const PUBLIC_QUESTION_FIELDS = Object.freeze([
  'id', 'type', 'topic', 'ctx', 'ctxNaslov', 'q', 'opts', 'items',
])

const examKeys = Object.keys(index.EXAMS)
const exams = new Map()

async function loadExam(examKey) {
  if (!Object.hasOwn(index.EXAMS, examKey)) return null
  if (exams.has(examKey)) return exams.get(examKey)
  const [{ EXAMS }, { getDistraktori }] = await Promise.all([
    import('@/app/discere/hrvatski/simulator/data/exams/index.js'),
    import('@/app/discere/hrvatski/simulator/data/distraktoriData.js'),
  ])
  const { qs, year, season, razina, jedinstven, label } = EXAMS[examKey]
  const secrets = {}
  const publicQs = qs.map(question => {
    // Rute i zapisi koriste tekstualni id, a u izvoru je dio brojčan.
    const id = String(question.id)
    const { sol, exp } = question
    // Zašto je odgovor pogrešan ne smije pisati uz točan: takav zapis brani stari ključ.
    // Iz istog razloga `expZaIspravak` (objašnjenje koje čeka ispravak) ne izlazi iz izvora.
    const wrong = getDistraktori(examKey, id)
    const distraktori = wrong && !Object.hasOwn(wrong, sol?.cl ?? '') ? wrong : null
    secrets[id] = { sol, exp, ...(distraktori && { distraktori }) }
    const out = {}
    for (const field of PUBLIC_QUESTION_FIELDS) if (question[field] !== undefined) out[field] = question[field]
    return { ...out, id }
  })
  const loaded = {
    exam: {
      key: examKey,
      meta: { key: examKey, year, season, razina, jedinstven: jedinstven === true, label, fullLabel: `${year} ${label}`,
        rok: structureFor(examKey) },
      qs: publicQs,
    },
    secrets,
  }
  exams.set(examKey, loaded)
  return loaded
}

export async function loadPublic(examKey) {
  return (await loadExam(examKey))?.exam ?? null
}

export async function loadHrvSecrets(examKey) {
  return (await loadExam(examKey))?.secrets ?? null
}

/** Esej ili sažetak s ključem i granicama roka, ili null. */
export async function loadWriting(key) {
  const kind = Object.hasOwn(index.ESEJI, key) ? 'esej' : Object.hasOwn(index.SAZECI, key) ? 'sazetak' : null
  if (!kind) return null
  const { ESEJI, SAZECI } = await import('@/app/discere/hrvatski/simulator/data/exams/index.js')
  const source = (kind === 'esej' ? ESEJI : SAZECI)[key]
  return { kind, source, limits: blockFor(rokEseja(source), kind) }
}

/** Za besplatni plan popis je informativan: rute mu rješenja ne šalju ni u vježbi. */
export function allowedExamKeys(tier) {
  return new Set(tier === 'free' ? FREE_PRACTICE_EXAMS.hrv : examKeys)
}

/** @param {{key?: string}} [meta] rok određuje bodove i granice ocjena */
export function score(qs, secrets, answers, meta) {
  const given = answers && typeof answers === 'object' ? answers : {}
  return scoreExam((qs ?? []).map(question => mergeSecrets(question, secrets)), given, meta?.key)
}

/** Bodovi i XP iz već spremljenog zbroja, bez ponovnog bodovanja. */
export function savedTotals({ pct, correct, total }, meta) {
  return { bodovi: getBodovi(meta?.key, correct, total), xpGain: calcXpGain(pct, total) }
}

export const hrvAdapter = Object.freeze({
  loadPublic,
  loadSecrets: loadHrvSecrets,
  loadWriting,
  allowedExamKeys,
  score,
  savedTotals,
  publicFields: PUBLIC_QUESTION_FIELDS,
})
