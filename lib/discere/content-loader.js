import { createExamsLoader } from './exam-client'
import { getDiscereSubject } from './subject-registry'

const SUBJECT_LOADERS = {
  bio: () => import('@/content/discere/bio/loaders.js'),
}

export async function loadSubjectModule(subjectId, registry = SUBJECT_LOADERS) {
  const loader = registry[subjectId]
  if (!loader) throw new Error(`Unknown Discere subject: ${subjectId}`)
  const module = await loader()
  if (!module?.index) {
    throw new Error(`Invalid Discere subject module: ${subjectId}`)
  }
  return module
}

export async function loadSubjectIndex(subjectId, registry = SUBJECT_LOADERS) {
  const module = await loadSubjectModule(subjectId, registry)
  return module.index
}

export async function loadExam(subjectId, examKey, registry = SUBJECT_LOADERS) {
  if (!registry[subjectId] && isCanonicalSubject(subjectId)) return createExamsLoader(subjectId).loadExamByKey(examKey, 'exam')
  const module = await loadSubjectModule(subjectId, registry)
  // ADR-001: predmet kojemu je izvor razdvojen (content/discere/<id>/exams/*.mjs
  // nosi answer/solution) namjerno nema klijentske exam loadere — ispit se
  // dohvaća rutom GET /api/sim/<id>/exam/<key>.
  if (!module.examLoaders) {
    return createExamsLoader(subjectId).loadExamByKey(examKey, 'exam')
  }
  const loader = module.examLoaders[examKey]
  if (!loader) throw new Error(`Unknown exam for ${subjectId}: ${examKey}`)
  const examModule = await loader()
  if (!examModule?.exam) throw new Error(`Exam module does not export exam: ${subjectId}/${examKey}`)
  return examModule.exam
}

// Uvezeni ispit nosi reviziju u javnom zapisu; stariji je imaju samo u popisu predmeta.
export async function loadExamVersion(subjectId, examKey, exam) {
  if (exam?.revision && exam?.contentVersion) return { revision: exam.revision, contentVersion: exam.contentVersion }
  if (!SUBJECT_LOADERS[subjectId]) return null
  const index = await loadSubjectIndex(subjectId)
  const entry = index.exams?.find(exam => exam.key === examKey)
  if (!entry?.revision || !entry?.contentVersion) return null
  return { revision: entry.revision, contentVersion: entry.contentVersion }
}

export function isCanonicalSubject(subjectId) {
  return getDiscereSubject(subjectId)?.runtime === 'canonical'
}

/** Neobjavljen predmet otvara se samo izvan produkcije, radi pregleda uvezenog ispita. */
export function isCanonicalExamAvailable(subjectId) {
  return isCanonicalSubject(subjectId)
    && (getDiscereSubject(subjectId).status === 'active' || process.env.NODE_ENV !== 'production')
}

export function canAccessCanonicalExam(subjectId, paid) {
  return paid || getDiscereSubject(subjectId)?.freeExam === true
}

export function registeredCanonicalSubjects() {
  return Object.keys(SUBJECT_LOADERS)
}
