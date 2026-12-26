import 'server-only' // @exam-secret
import { NextResponse } from 'next/server'
import { getAdapter } from './registry'
import { mergeSecrets, stripQuestions } from './index'
import { catalog, latestSummer, limited } from './summer'

const fields = ['id','type','q','opts','items','rights','topic','section','ctx','ctxNaslov','context','points','note']

async function legacy(subject, key) {
  if (subject === 'hrv') {
    const { EXAMS } = await import('@/app/discere/hrvatski/simulator/data/exams')
    const { chk } = await import('@/app/discere/hrvatski/simulator/utils/qcore')
    return { qs: EXAMS[key].qs, check: chk }
  }
  const { matAdapter } = await import('./subjects/mat')
  const { isAnswerCorrect } = await import('@/lib/mat-grading')
  const [exam, secrets] = await Promise.all([matAdapter.loadPublic(key), matAdapter.loadSecrets(key)])
  return { qs:exam.qs.map(q => mergeSecrets(q, secrets)), check:isAnswerCorrect }
}

export function legacyGrade(subject, pct) {
  const thresholds = subject === 'hrv' ? [50,60,75,90] : [40,55,70,85]
  return 1 + thresholds.filter(min => pct >= min).length
}

function scoreLegacy(subject, {qs,check}, answers) {
  const types = subject === 'hrv' ? ['mc','mat'] : ['mc','sa']
  let total = 0, earned = 0
  const scores = {}
  for (const q of qs) {
    if (!types.includes(q.type)) continue
    const points = Number(q.points) || 1
    scores[q.id] = check(q, answers[q.id]) === true
    if (scores[q.id]) earned += points
    total += points
  }
  const pct = Math.round(100 * earned / Math.max(1,total))
  return { cor:Object.values(scores).filter(v=>v === true).length, total:qs.filter(q=>types.includes(q.type)).length,
    pct, grade:legacyGrade(subject, pct) }
}

export async function guestExam(request, subject, key, answers) {
  const json = (body,status=200) => NextResponse.json(body,{status,headers:{
    'Cache-Control':'private, no-store', Vary:'Cookie', ...(status === 429 && {'Retry-After':'60'}),
  }})
  if (limited(request, answers ? 'grade' : 'exam')) return json({error:'Pokušaj ponovno za minutu.'},429)
  if (!key || key !== latestSummer(await catalog(subject))) return json({error:'Za ovaj ispit potrebna je prijava.'},401)
  const old = subject === 'hrv' || subject === 'mat'
  const adapter = old ? null : getAdapter(subject)
  const exam = old ? await legacy(subject,key) : await adapter.loadPublic(key)
  if (!exam?.qs?.length) return json({error:'Ispit nije dostupan.'},404)
  const qs = stripQuestions(exam.qs, fields)
  if (!answers) return json({key,qs,keys:'none'})
  const secrets = old ? Object.fromEntries(exam.qs.map(q=>[q.id,q])) : await adapter.loadSecrets(key)
  if (!secrets) return json({error:'Provjera nije dostupna.'},503)
  try {
    const result = old ? scoreLegacy(subject,exam,answers) : await adapter.score(qs,secrets,answers)
    // Gost dobiva samo ocjenu i bodove. Rezultat po zadatku i službeni odgovori
    // dio su besplatnog računa.
    return json({ pct:result.pct, grade:result.grade, cor:result.cor, total:result.total })
  } catch { return json({error:'Provjeri format odgovora.'},400) }
}
