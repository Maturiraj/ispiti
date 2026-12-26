import 'server-only' // @exam-secret
// ADR-001 — adapter hrvatskog jezika za zajedničke rute /api/sim/hrv/….
//
// Izvor istine ostaje app/discere/hrvatski/simulator/data/exams/index.js. Uvozi se tek
// na zahtjev i samo na poslužitelju, pa nema druge kopije sadržaja koju treba usklađivati.
import { scoreExam } from '@/app/discere/hrvatski/simulator/utils/scoring.js'
import { FREE_PRACTICE_EXAMS } from '@/lib/exam-secrets/free-policy'
import { mergeSecrets } from '@/lib/exam-secrets'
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
    const distraktori = getDistraktori(examKey, id)
    const { sol, exp } = question
    secrets[id] = { sol, exp, ...(distraktori && { distraktori }) }
    const out = {}
    for (const field of PUBLIC_QUESTION_FIELDS) if (question[field] !== undefined) out[field] = question[field]
    return { ...out, id }
  })
  const loaded = {
    exam: {
      key: examKey,
      meta: { year, season, razina, jedinstven: jedinstven === true, label, fullLabel: `${year} ${label}` },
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

/** Model-ključ jednog eseja, ili null. */
export async function loadEssayKey(essayKey) {
  if (!Object.hasOwn(index.ESEJI, essayKey)) return null
  const { ESEJI } = await import('@/app/discere/hrvatski/simulator/data/exams/index.js')
  return ESEJI[essayKey].ocjenaKljuc ?? null
}

/** Za besplatni plan popis je informativan: rute mu rješenja ne šalju ni u vježbi. */
export function allowedExamKeys(tier) {
  return new Set(tier === 'free' ? FREE_PRACTICE_EXAMS.hrv : examKeys)
}

/** @param {{year?: number}} [meta] godina određuje bodovnu skalu */
export function score(qs, secrets, answers, meta) {
  const given = answers && typeof answers === 'object' ? answers : {}
  return scoreExam((qs ?? []).map(question => mergeSecrets(question, secrets)), given, meta?.year)
}

export const hrvAdapter = Object.freeze({
  loadPublic,
  loadSecrets: loadHrvSecrets,
  loadEssayKey,
  allowedExamKeys,
  score,
  publicFields: PUBLIC_QUESTION_FIELDS,
})
