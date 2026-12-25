import { createExamsLoader } from './exam-client'
import { getDiscereSubject } from './subject-registry'

const SUBJECT_LOADERS = {
  bio: () => import('@/content/discere/bio/loaders.js'),
}

export async function loadSubjectModule(subjectId, registry = SUBJECT_LOADERS) {
  const loader = registry[subjectId]
  if (!loader) throw new Error(`Unknown Discere subject: ${subjectId}`)
  const subjectModule = await loader()
  if (!subjectModule?.index) {
    throw new Error(`Invalid Discere subject module: ${subjectId}`)
  }
  return subjectModule
}

export async function loadSubjectIndex(subjectId, registry = SUBJECT_LOADERS) {
  const subjectModule = await loadSubjectModule(subjectId, registry)
  return subjectModule.index
}

export async function loadExam(subjectId, examKey, registry = SUBJECT_LOADERS) {
  const subjectModule = await loadSubjectModule(subjectId, registry)
  // ADR-001: predmet kojemu je izvor razdvojen (content/discere/<id>/exams/*.mjs
  // nosi answer/solution) namjerno nema klijentske exam loadere — ispit se
  // dohvaća rutom GET /api/sim/<id>/exam/<key>.
  if (!subjectModule.examLoaders) {
    return createExamsLoader(subjectId).loadExamByKey(examKey, 'exam')
  }
  const loader = subjectModule.examLoaders[examKey]
  if (!loader) throw new Error(`Unknown exam for ${subjectId}: ${examKey}`)
  const examModule = await loader()
  if (!examModule?.exam) throw new Error(`Exam module does not export exam: ${subjectId}/${examKey}`)
  return examModule.exam
}

export async function loadExamVersion(subjectId, examKey) {
  const index = await loadSubjectIndex(subjectId)
  const entry = index.exams?.find(exam => exam.key === examKey)
  if (!entry?.revision || !entry?.contentVersion) return null
  return { revision: entry.revision, contentVersion: entry.contentVersion }
}

export function isBiologyExamAvailable() {
  const subject = getDiscereSubject('bio')
  return subject?.status === 'active'
    || (subject?.status === 'qa' && process.env.NODE_ENV !== 'production')
}

export function canAccessBiologyExam(paid) {
  return paid || getDiscereSubject('bio')?.freeExam === true
}

export function registeredCanonicalSubjects() {
  return Object.keys(SUBJECT_LOADERS)
}
