import 'server-only' // @exam-secret
import { NextResponse } from 'next/server'
import { getAdapter } from './registry'
import { stripQuestions } from './index'
import { withAwarded } from './awarded'
import { countUnanswered } from './complete'
import { catalog, latestSummer, limited } from './summer'

const fields = ['id','type','q','opts','items','rights','topic','section','nsel','ctx','ctxNaslov','context','points','note']

async function legacy(key) {
  const { examLoaders } = await import('@/content/simulator/mat/exam-loaders')
  const { isAnswerCorrect } = await import('@/lib/mat-grading')
  return { qs:(await examLoaders[key]()).qs, check:isAnswerCorrect }
}

export function legacyGrade(pct) {
  return 1 + [40,55,70,85].filter(min => pct >= min).length
}

function scoreLegacy({qs,check}, answers) {
  const types = ['mc','sa']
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
  return { scores, cor:Object.values(scores).filter(v=>v === true).length, total:qs.filter(q=>types.includes(q.type)).length,
    pct, grade:legacyGrade(pct) }
}

export async function guestExam(request, subject, key, answers) {
  const json = (body,status=200) => NextResponse.json(body,{status,headers:{
    'Cache-Control':'private, no-store', Vary:'Cookie', ...(status === 429 && {'Retry-After':String(answers ? 3600 : 60)}),
  }})
  if (limited(request, answers ? 'grade' : 'exam')) return json({error:answers ? 'Previše predaja s ove mreže. Pokušaj ponovno za sat vremena ili otvori besplatan račun.' : 'Pokušaj ponovno za minutu.'},429)
  if (!key || key !== latestSummer(await catalog(subject))) return json({error:'Za ovaj ispit potrebna je prijava.'},401)
  const old = subject === 'mat'
  const adapter = old ? null : getAdapter(subject)
  const exam = old ? await legacy(key) : await adapter.loadPublic(key)
  if (!exam?.qs?.length) return json({error:'Ispit nije dostupan.'},404)
  const qs = stripQuestions(exam.qs, fields)
  if (!answers) return json({key,qs,keys:'none'})
  const secrets = old ? Object.fromEntries(exam.qs.map(q=>[q.id,q])) : await adapter.loadSecrets(key)
  if (!secrets) return json({error:'Provjera nije dostupna.'},503)
  try {
    const result = old ? scoreLegacy(exam,answers) : await adapter.score(qs,secrets,withAwarded(subject,key,secrets,answers),exam.meta)
    // Uz jedan odgovor ukupan bi rezultat otkrio baš taj zadatak.
    const auto = Object.values(result.scores).filter(v=>typeof v === 'boolean').length
    if (countUnanswered(exam.qs,result.scores,answers) > auto / 2) {
      return json({error:'Za ocjenu odgovori barem na polovicu zadataka.'},422)
    }
    // Gost dobiva samo ocjenu i bodove. Rezultat po zadatku i službeni odgovori
    // dio su besplatnog računa.
    return json({ pct:result.pct, grade:result.grade, cor:result.cor, total:result.total,
      ...(exam.meta?.rok?.nepotvrdeno.includes('granice') && { approximate:true }) })
  } catch { return json({error:'Provjeri format odgovora.'},400) }
}
