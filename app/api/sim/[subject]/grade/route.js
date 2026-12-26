import { officialAnswers } from '@/lib/exam-secrets/official'
import { noteAwarded, withAwarded } from '@/lib/exam-secrets/awarded'
import { countUnanswered } from '@/lib/exam-secrets/complete'
import { OFFICIAL_SUBJECTS, officialResult } from '@/lib/exam-secrets/official-result'
import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getUserTier } from '@/lib/billing/subscriptions'
import { normalizeTier, isPaidTier } from '@/lib/billing/getEffectiveTier'
import { checkRateLimit, consumeRateLimitSlots } from '@/lib/rate-limit'
import { getAdapter } from '@/lib/exam-secrets/registry'
import { collectQuestionIds, stripQuestions } from '@/lib/exam-secrets'
import { canonicalManualReview, FREE_LIMIT } from '@/lib/exam-secrets/free-policy'
import { canAccessBiologyExam, isBiologyExamAvailable, loadExamVersion } from '@/lib/discere/content-loader'
import {
  DAY_MS,
  GRADE_DAILY_BUDGET,
  GRADE_MIN_INTERVAL_MS,
  GRADE_PRACTICE_BUDGET,
  budgetSlots,
} from '@/lib/exam-secrets/grade-policy'

export const dynamic = 'force-dynamic'

const SUBJECT_PATTERN = /^[a-z]{2,16}$/
const EXAM_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const ATTEMPT_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

/** Gornje granice ulaza — sve što ih probije je napad, ne pokušaj. */
const MAX_ANSWER_ENTRIES = 500
const MAX_ANSWER_STRING = 2000
const MAX_NESTED_ENTRIES = 64
const MAX_DURATION_SEC = 24 * 60 * 60
const MAX_QTIME_SEC = 24 * 60 * 60

const HEADERS = Object.freeze({
  'Cache-Control': 'private, no-store',
  Vary: 'Cookie',
})

/** Postgres/PostgREST kodovi kad migracija sa stupcem još nije pokrenuta. */
const UNKNOWN_COLUMN = new Set(['42703', 'PGRST204'])
/** Jedinstveni indeks (user_id, attempt_id) — isti pokušaj je već upisan. */
const UNIQUE_VIOLATION = '23505'
let warnedMissingAttemptColumn = false
let warnedMissingResultColumns = false

/** Dio službenog zapisa iz kojeg se ista predaja vraća bez ponovnog bodovanja. */
const OFFICIAL_COLUMNS = 'answers, pct, grade, correct, total, topic_breakdown, question_results'

/**
 * Stupci koje adapter smije dodati u `sim_progress` preko `result.progressRow`.
 * Allowlista: adapter ne smije pisati u user_id, subject ni pct. Vrijednosti se
 * provjeravaju prije upisa (isti razlog kao za `answers` — pad INSERT-a ruta
 * prašta, pa bi neispravan tip tiho pojeo redak).
 */
const PROGRESS_ROW_COLUMNS = Object.freeze([
  'result_version',
  'score_pct',
  'earned_points',
  'max_points',
  'manual_pending',
  'unanswered',
])

/**
 * Je li greška "taj stupac ne postoji", i to za JEDAN OD navedenih stupaca?
 *
 * Ime stupca je obavezan dio provjere, ne dodatak uz kod. Okruženje zna imati
 * pokrenutu jednu migraciju, a drugu ne: greška o nedostajućem `attempt_id`
 * koja se prepozna samo po kodu (42703/PGRST204) prvo obriše stupce rezultata
 * v2, pa upis prođe tek nakon što ispadnu i oni i attempt_id — redak ostane bez
 * stupaca koji u bazi postoje, uz upozorenje koje vodi na krivu migraciju.
 * Postgres i PostgREST u poruci uvijek imenuju stupac ("column \"x\" of
 * relation …", "Could not find the 'x' column …"), pa je usporedba imena
 * pouzdana i sužava fallback na točno onaj skup stupaca koji doista nedostaje.
 */
function isUnknownColumn(error, columns = ['attempt_id']) {
  if (!error) return false
  const text = `${error.message ?? ''} ${error.details ?? ''} ${error.hint ?? ''}`
  if (!columns.some((column) => text.includes(column))) return false
  if (error.code) return UNKNOWN_COLUMN.has(error.code)
  // Bez koda (neki klijenti ga ne prosljeđuju) ostaje samo poruka.
  return /column|schema cache|ne postoji|does not exist/i.test(text)
}

function fail(message, status, extraHeaders) {
  return NextResponse.json({ error: message }, { status, headers: { ...HEADERS, ...extraHeaders } })
}

/* ── provjera ulaza ────────────────────────────────────────────────────────
   Sve što ide u `jsonb` mora proći ovdje. Postgres odbija NUL bajt u jsonb-u i
   vrijednost izvan raspona `int4`, a takav pad INSERT-a je bio besplatan način
   da se predaja ocijeni bez traga (vidi zaglavlje). */

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isSafeText(value) {
  return typeof value === 'string' && value.length <= MAX_ANSWER_STRING && !value.includes('\u0000')
}

function isSafeScalar(value) {
  if (value === null || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  return isSafeText(value)
}

/** Odgovor je skalar, ili plitka struktura skalara (npr. mapa parova kod 'mat'). */
function isSafeAnswer(value, depth = 0) {
  if (isSafeScalar(value)) return true
  if (depth >= 2) return false
  if (Array.isArray(value)) {
    return value.length <= MAX_NESTED_ENTRIES && value.every(item => isSafeAnswer(item, depth + 1))
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value)
    if (keys.length > MAX_NESTED_ENTRIES) return false
    return keys.every(key => isSafeText(key) && isSafeAnswer(value[key], depth + 1))
  }
  return false
}

function isSafeAnswerMap(map) {
  const keys = Object.keys(map)
  if (keys.length > MAX_ANSWER_ENTRIES) return false
  return keys.every(key => isSafeText(key) && isSafeAnswer(map[key]))
}

/** Zadrži samo ključeve koji doista postoje u ovom ispitu. */
function pickKnown(source, ids, transform) {
  const out = {}
  for (const id of ids) {
    if (!Object.prototype.hasOwnProperty.call(source, id)) continue
    const value = transform ? transform(source[id]) : source[id]
    if (value !== undefined) out[id] = value
  }
  return out
}

function asQTime(value) {
  if (!Number.isFinite(value)) return undefined
  return Math.min(MAX_QTIME_SEC, Math.max(0, Math.round(value)))
}

/* ── idempotencija ─────────────────────────────────────────────────────────
   Tri razine. Memorija je najbrža i pokriva ponovni klik u istoj instanci;
   sim_progress.attempt_id je trajan, ali ovisi o pokrenutoj migraciji; zato
   iznad oboga stoji otisak (attemptId + odgovori) u ai_rate_limit, koji vrijedi
   kroz instance i bez te migracije.

   Ponovljena predaja ISTIH odgovora ne troši ni razmak ni budžet: rezultat je
   čista funkcija (ispit, odgovori), pa ponavljanje ne otkriva ni jedan novi bit.
   Budžet time zapravo broji RAZLIČITE skupove odgovora — upravo ono što oracle
   napad treba, a legitiman korisnik ne. */
const ATTEMPT_CACHE_MAX = 500
const attemptCache = new Map()
const BIOLOGY_ADMISSION_MAX = 128
const BIOLOGY_ADMISSION_TTL_MS = 10 * 60 * 1000
const biologyAdmissions = new Map()

function readAttemptCache(key) {
  const hit = attemptCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at >= DAY_MS) {
    attemptCache.delete(key)
    return null
  }
  return hit.body
}

function writeAttemptCache(key, body) {
  if (attemptCache.size >= ATTEMPT_CACHE_MAX) attemptCache.delete(attemptCache.keys().next().value)
  attemptCache.set(key, { at: Date.now(), body })
}

function readBiologyAdmission(key) {
  const hit = biologyAdmissions.get(key)
  if (!hit) return null
  if (Date.now() - hit.at < BIOLOGY_ADMISSION_TTL_MS) return hit.fingerprint
  biologyAdmissions.delete(key)
  return null
}

function recordBiologyAdmission(key, fingerprint) {
  if (biologyAdmissions.size >= BIOLOGY_ADMISSION_MAX) {
    biologyAdmissions.delete(biologyAdmissions.keys().next().value)
  }
  biologyAdmissions.set(key, { at: Date.now(), fingerprint })
}

/** Stabilan JSON (ključevi po abecedi) — otisak ne smije ovisiti o redoslijedu. */
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (isPlainObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value === undefined ? null : value)
}

function answersFingerprint(answers) {
  return createHash('sha256').update(stableStringify(answers)).digest('hex').slice(0, 32)
}

async function findPriorAttempt(db, userId, subject, examKey, attemptId) {
  const { data, error } = await db
    .from('sim_progress')
    .select('answers, exam_mode')
    .eq('user_id', userId)
    .eq('subject', subject)
    .eq('exam_key', examKey)
    .eq('attempt_id', attemptId)
    .eq('verified', true)
    .maybeSingle()

  if (error) {
    if (!isUnknownColumn(error)) console.error('[sim/grade] provjera attemptId-a nije uspjela.', error)
    return null
  }
  return data ?? null
}

/**
 * Potroši jedno mjesto dnevnog budžeta.
 *
 * Mjesta su ključevi u ai_rate_limit s prozorom od 24 h, pa je "koliko je
 * predaja ostalo" izvedeno iz tablice koju korisnik ne smije ni čitati ni
 * brisati. Vježbanje ide od dna (0…), ispitni mod od vrha (…N-1), pa
 * GRADE_DAILY_BUDGET - GRADE_PRACTICE_BUDGET mjesta ostaje nedostupno
 * vježbanju — ispitni pokušaj se ne može potrošiti u vježbanju.
 */
function consumeBudgetSlot(userId, subject, examKey, examMode) {
  return consumeRateLimitSlots(
    userId,
    budgetSlots(examMode),
    slot => `sim-grade-day:${subject}:${examKey}:${slot}`,
    DAY_MS,
  )
}

async function insertProgress(db, row, extraColumns = []) {
  const { error } = await db.from('sim_progress').insert(row)
  if (!error) return null
  // Jedinstveni indeks (user_id, attempt_id): isti pokušaj je već upisan, što je
  // točno ono što idempotencija i traži — nije greška.
  if (error.code === UNIQUE_VIOLATION) return error

  // Stupci rezultata v2 (result_version, earned_points…) dolaze iz migracije
  // koja u starijem okruženju možda nije pokrenuta. Rezultat je ipak točan, pa
  // se redak upisuje bez njih umjesto da se izgubi.
  if (extraColumns.length && isUnknownColumn(error, extraColumns)) {
    if (!warnedMissingResultColumns) {
      warnedMissingResultColumns = true
      console.warn(
        `[sim/grade] sim_progress nema stupce rezultata v2 (${extraColumns.join(', ')}) — `
          + 'redak se upisuje bez njih. Pokreni migraciju sim_progress za canonical predmete.',
      )
    }
    const reduced = { ...row }
    for (const column of extraColumns) delete reduced[column]
    return insertProgress(db, reduced)
  }

  if (row.exam_mode || !isUnknownColumn(error) || !('attempt_id' in row)) return error

  if (!warnedMissingAttemptColumn) {
    warnedMissingAttemptColumn = true
    console.warn(
      '[sim/grade] sim_progress.attempt_id ne postoji — pokreni migraciju '
        + 'supabase/migrations/20260922000000_sim_progress_attempt_id.sql. '
        + 'Do tada idempotenciju drži otisak pokušaja u ai_rate_limit.',
    )
  }
  // `extraColumns` se PRENOSI dalje: u okruženju bez obje migracije Postgres
  // prijavi jedan stupac po pokušaju, pa drugi krug mora još uvijek znati koje
  // stupce smije ispustiti.
  const { attempt_id: _ignored, ...withoutAttemptId } = row
  return insertProgress(db, withoutAttemptId, extraColumns)
}

async function saveVerified(row, extraColumns) {
  try {
    return await insertProgress(createAdminClient(), row, extraColumns)
  } catch (error) {
    return error instanceof Error ? error : { message: 'upis nije uspio' }
  }
}

/** Je li ova predaja (isti attemptId i odgovori) već zaprimljena. Samo čita. */
async function wasSubmitted(userId, replayKey) {
  try {
    const { data, error } = await createAdminClient().from('ai_rate_limit').select('route')
      .eq('user_id', userId).eq('route', replayKey).maybeSingle()
    return !error && !!data
  } catch {
    return false
  }
}

/* ── ocjenjivanje ──────────────────────────────────────────────────────────── */

function clampPct(value) {
  const pct = Math.round(Number(value))
  if (!Number.isFinite(pct)) return 0
  return Math.min(100, Math.max(0, pct))
}

/**
 * Bodovi samo onih pitanja koja nemaju automatsku ocjenu (`scores[qid] === null`
 * — ručni ili neispravan tip). Za njih `possible` i `earned` ne otkrivaju ništa
 * što `scores` već ne kaže, a bez njih free korisnik nakon eseja nema ni broj
 * bodova uz rubriku.
 */
function manualOnlyPoints(result) {
  const scores = isPlainObject(result?.scores) ? result.scores : {}
  const out = {}
  for (const [qid, value] of Object.entries(result.points)) {
    if (scores[qid] === null || scores[qid] === undefined) out[qid] = value
  }
  return out
}

/** Vježba prije prve predaje: samo ukupan rezultat, bez ijednog podatka po zadatku. */
function totalsOnly(result) {
  return {
    pct: clampPct(result.pct),
    grade: result.grade ?? null,
    cor: Number(result.cor) || 0,
    total: Number(result.total) || 0,
    bodovi: result.bodovi ?? null,
    awaitingSubmission: true,
    ...(result.serverSaved === false && { serverSaved: false }),
  }
}

function buildBody(result, paid) {
  if (result.awaitingSubmission) return totalsOnly(result)
  const body = {
    pct: clampPct(result?.pct),
    grade: result?.grade ?? null,
    cor: Number(result?.cor) || 0,
    total: Number(result?.total) || 0,
    bodovi: result?.bodovi ?? null,
    xpGain: Number(result?.xpGain) || 0,
    scores: isPlainObject(result?.scores) ? result.scores : {},
  }
  if (result.repeated) {
    body.repeated = true
    body.xpGain = 0
  }
  if (result.serverSaved === false) body.serverSaved = false
  if (paid && result.details) body.details = result.details
  if (result.officialAnswers) {
    body.officialAnswers = result.officialAnswers
    // Točne čestice povezivanja: samo uz službene odgovore, dakle nakon predaje.
    if (isPlainObject(result.parts)) body.parts = result.parts
  }
  // Bodovi po pitanju (canonical: { earned, possible }). Predmet koji ih nema
  // (engleski nema bodove po pitanju) polje ne dobiva.
  //
  // FREE dobiva bodove samo RUČNIH zadataka. Djelomični bodovi automatski
  // ocijenjenog zadatka su oracle jači od ugovora `scores: true/false`: kod
  // `fill` s četiri praznine `points[qid].earned = 0.75` uz `scores[qid] = false`
  // kaže točan BROJ pogođenih praznina, isto za `matching` i `true_false`. To je
  // po predaji bitno više bitova nego točno/netočno, a amandman ADR §5a
  // („slobodan tekst, ponavljanje ne otkriva novi bit") pokriva samo ručne
  // zadatke — oni automatske usporedbe nemaju, pa im bodovi nisu oracle.
  // Plaćeni tier iste ključeve već ima u pregledniku, pa njemu ne uzima ništa.
  if (isPlainObject(result?.points)) {
    body.points = paid ? result.points : manualOnlyPoints(result)
  }
  // AMANDMAN ADR §5a: rubrika, model odgovora i bodovi RUČNIH zadataka idu svim
  // tierovima nakon predaje. Nisu oracle — ručni zadatak nema automatske
  // usporedbe, pa bez njih free korisnik nema nikakvu povratnu informaciju.
  // Razrada (`solution`, `explanation`) i dalje ostaje Standard sadržaj.
  if (isPlainObject(result?.review)) body.review = result.review
  // topicBreakdown je razrada po temama — Standard sadržaj. Server ga svejedno
  // izračuna jer ga upisuje u sim_progress, ali free korisniku ne izlazi.
  if (paid) body.topicBreakdown = isPlainObject(result?.topicBreakdown) ? result.topicBreakdown : {}
  return body
}

/**
 * Dodatni stupci `sim_progress` koje je dao adapter. Nepoznat ključ i neispravan
 * tip se tiho ispuštaju — upis ne smije pasti zbog adaptera.
 *
 * @param {object} result
 * @returns {Record<string, unknown>}
 */
function progressExtras(result) {
  const source = result?.progressRow
  if (!isPlainObject(source)) return {}
  const out = {}
  for (const column of PROGRESS_ROW_COLUMNS) {
    const value = source[column]
    if (value === undefined) continue
    if (typeof value === 'boolean') out[column] = value
    else if (typeof value === 'number') { if (Number.isFinite(value)) out[column] = value }
    else if (Array.isArray(value)) out[column] = value.filter((item) => isSafeText(item)).slice(0, MAX_ANSWER_ENTRIES)
    else if (isSafeText(value)) out[column] = value
  }
  return out
}

function buildProgressRow(submission, exam, result, extras) {
  const { userId, subject, examKey, examMode, answers, qTimes, durationSec, attemptId } = submission
  const razinaRaw = exam.meta?.razinaCode ?? exam.meta?.razina
  return {
    user_id: userId,
    subject,
    exam_key: examKey,
    exam_label: exam.meta?.fullLabel ?? exam.meta?.label ?? null,
    razina: razinaRaw === 'A' || razinaRaw === 'B' ? razinaRaw : null,
    pct: clampPct(result?.pct),
    grade: result?.grade ?? null,
    correct: Number(result?.cor) || 0,
    total: Number(result?.total) || 0,
    exam_mode: examMode,
    answers,
    q_times: qTimes,
    topic_breakdown: isPlainObject(result?.topicBreakdown) ? result.topicBreakdown : {},
    duration_sec: durationSec,
    attempt_id: attemptId,
    ...extras,
  }
}

function biologySaveFailed() {
  return fail('Rezultat nije spremljen. Pokušaj ponovno.', 503)
}

function biologyAttemptConflict() {
  return fail('Ovaj identifikator pripada drugoj predaji. Otvori ispit za novi pokušaj.', 409)
}

function findBiologyProgress(db, userId, attemptId) {
  return db.from('sim_progress')
    .select('subject, exam_key, exam_mode, answers, q_times, duration_sec, pct, grade, correct, total')
    .eq('user_id', userId)
    .eq('attempt_id', attemptId)
    .maybeSingle()
}

function matchesBiologySubmission(saved, submission) {
  return saved.subject === submission.subject && saved.exam_key === submission.examKey
    && saved.exam_mode === submission.examMode && saved.duration_sec === submission.durationSec
    && stableStringify(saved.answers) === stableStringify(submission.answers)
    && stableStringify(saved.q_times) === stableStringify(submission.qTimes)
}

function matchesBiologyProgress(saved, row, submission) {
  return matchesBiologySubmission(saved, submission)
    && ['pct', 'correct', 'total']
      .every(field => saved[field] === row[field])
    && (saved.grade ?? null) === (row.grade == null ? null : String(row.grade))
}

async function insertBiologyProgress(db, row, extraColumns) {
  const { error } = await db.from('sim_progress').insert(row)
  if (!extraColumns.length || !isUnknownColumn(error, extraColumns)) return error
  // Environments on the legacy result schema still retain the unique attempt.
  const legacy = { ...row }
  for (const column of extraColumns) delete legacy[column]
  const fallback = await db.from('sim_progress').insert(legacy)
  return fallback.error
}

function buildBiologyBody(result, paid, version, attemptId, secrets) {
  const body = buildBody(result, paid)
  const manual = Object.fromEntries(Object.entries(body.review?.manual ?? {})
    .map(([id, fields]) => [id, canonicalManualReview(fields, secrets[id])]))
  const manualPossiblePoints = Object.values(manual).reduce((sum, task) => sum + (task.points ?? 0), 0)
  const { earned_points, max_points, manual_pending, unanswered } = result.progressRow
  return {
    ...body,
    ...version,
    attemptId,
    serverSaved: true,
    review: { manual },
    summary: {
      earnedPoints: earned_points,
      maxPoints: max_points,
      autoPossiblePoints: max_points - manualPossiblePoints,
      manualPossiblePoints,
      manualPending: manual_pending,
      unanswered,
    },
  }
}

async function gradeBiology({ db, submission, version, exam, adapter, publicQs, paid, loadSecretsOrFail }) {
  const { userId, attemptId, subject, examKey, examMode, answers, qTimes, durationSec } = submission
  const revisionSuffix = createHash('sha256').update(JSON.stringify([version.revision, version.contentVersion]))
    .digest('hex').slice(0, 20)
  if (!attemptId.endsWith(`-${revisionSuffix}`)) return biologyAttemptConflict()

  const cacheKey = `bio-admission|${userId}|${attemptId}`
  const fingerprint = createHash('sha256').update(stableStringify({
    subject, examKey, examMode, ...version, answers, qTimes, durationSec,
  })).digest('hex')

  try {
    const admitted = readBiologyAdmission(cacheKey)
    const prior = await findBiologyProgress(db, userId, attemptId)
    if (prior.error) return biologySaveFailed()
    if ((admitted && admitted !== fingerprint) || (prior.data && !matchesBiologySubmission(prior.data, submission))) {
      return biologyAttemptConflict()
    }

    // A browser-owned progress row alone does not prove quota admission.
    // The in-process marker permits retries after an interrupted save. A
    // different process must still consult the normal limits.
    if (!admitted) {
      const limit = await checkRateLimit(userId, `sim-grade:${subject}:${examKey}`, GRADE_MIN_INTERVAL_MS)
      if (limit.limited) {
        return fail(`Pokušaj ponovno za ${limit.retryAfterSec} s.`, 429, { 'Retry-After': String(limit.retryAfterSec) })
      }
      // QA biology does not distribute keys to any tier, so protection
      // against repeated probing applies to every new biology attempt.
      const budget = await consumeBudgetSlot(userId, subject, examKey, examMode)
      if (!budget.ok) {
        return fail('Iskorišten je dnevni budžet za ovaj ispit. Pokušaj ponovno nakon isteka ograničenja.', 429,
          { 'Retry-After': String(budget.retryAfterSec) })
      }
      recordBiologyAdmission(cacheKey, fingerprint)
    }

    const secrets = await loadSecretsOrFail()
    if (!secrets) return fail('Ispit se trenutačno ne može ocijeniti. Pokušaj ponovno.', 503)
    const result = await adapter.score(publicQs, secrets, answers)
    const extras = progressExtras(result)
    const row = buildProgressRow(submission, exam, result, extras)
    let saved = prior.data
    if (!saved) {
      // A missing attempt_id remains a save failure even on the legacy
      // result schema. Retrying without the ID cannot guarantee one row.
      const error = await insertBiologyProgress(db, row, Object.keys(extras))
      if (error) {
        const persisted = await findBiologyProgress(db, userId, attemptId)
        if (persisted.error || !persisted.data) return biologySaveFailed()
        saved = persisted.data
      }
    }
    if (saved && !matchesBiologyProgress(saved, row, submission)) return biologyAttemptConflict()
    return NextResponse.json(buildBiologyBody(result, paid, version, attemptId, secrets), { headers: HEADERS })
  } catch {
    return biologySaveFailed()
  }
}

export async function POST(request, { params } = {}) {
  const resolved = await params
  const subject = resolved?.subject ?? ''
  if (!SUBJECT_PATTERN.test(subject)) return fail('Neispravni parametri.', 400)

  const body = await request.json().catch(() => null)
  if (!isPlainObject(body)) return fail('Neispravno tijelo zahtjeva.', 400)

  const examKey = typeof body.examKey === 'string' ? body.examKey : ''
  const attemptId = typeof body.attemptId === 'string' ? body.attemptId : ''
  if (!EXAM_KEY_PATTERN.test(examKey) || !ATTEMPT_ID_PATTERN.test(attemptId)) {
    return fail('Neispravni parametri.', 400)
  }
  if (!isPlainObject(body.answers)) return fail('Nedostaju odgovori.', 400)
  if (!isSafeAnswerMap(body.answers)) return fail('Neispravni odgovori.', 400)

  const sentQTimes = isPlainObject(body.qTimes) ? body.qTimes : {}
  const examMode = body.examMode !== false
  const durationSec = Number.isInteger(body.durationSec)
    && body.durationSec >= 0
    && body.durationSec <= MAX_DURATION_SEC
    ? body.durationSec
    : null

  const supabase = await createClient()
  const { data: auth } = await supabase.auth.getUser()
  const user = auth?.user
  // Gost se izričito predstavlja: istekla sesija mora vratiti 401 i sačuvati odgovore.
  if (!user && body.guest === true && examMode && ['eng','soc','mat','hrv'].includes(subject)) {
    const { guestExam } = await import('@/lib/exam-secrets/guest')
    return guestExam(request, subject, examKey, body.answers)
  }
  if (!user) return fail('Prijava je obavezna.', 401)
  const biology = subject === 'bio'
  if (biology && !isBiologyExamAvailable()) return fail('Predmet nije dostupan.', 404)

  const adapter = getAdapter(subject)
  if (!adapter) return fail('Predmet nije dostupan.', 404)

  const exam = await adapter.loadPublic(examKey)
  if (!exam) return fail('Ispit ne postoji.', 404)

  const scoreAnswers = (qs, secrets, given) => adapter.score(qs, secrets, withAwarded(subject, examKey, secrets, given), exam.meta)

  const tier = normalizeTier(await getUserTier(user.id))
  const paid = isPaidTier(tier)
  let version = null
  if (biology) {
    if (!canAccessBiologyExam(paid)) return fail('Ovaj ispit nije dostupan za tvoj paket.', 403)
    if (typeof body.revision !== 'string' || typeof body.contentVersion !== 'string') {
      return fail('Za predaju ispita potrebna je revizija sadržaja.', 400)
    }
    version = await loadExamVersion(subject, examKey)
    if (!version || (exam.meta?.version && exam.meta.version !== version.contentVersion)) {
      return fail('Revizija ispita trenutno nije dostupna.', 503)
    }
    if (body.revision !== version.revision || body.contentVersion !== version.contentVersion) {
      return fail('Ova revizija ispita više nije dostupna.', 409)
    }
  }

  // Ponovljeni attemptId vraća ISTI odgovor i ne troši ni limit ni budžet.
  const cacheKey = `${tier}|${examMode}|${user.id}|${subject}|${examKey}|${attemptId}|${answersFingerprint(body.answers)}|${body.checkOnly === true}`
  const cached = biology ? null : readAttemptCache(cacheKey)
  if (cached) return NextResponse.json(buildBody(cached, paid), { headers: HEADERS })

  const publicQs = stripQuestions(exam.qs, adapter.publicFields)
  // Odgovori i vremena svedeni na pitanja koja ovaj ispit doista ima: višak
  // ključeva ocjenjivanje ionako ignorira, a u `jsonb` nema što tražiti.
  // Rekurzivno: kod grupnih zadataka (passage_group…) odgovori stoje pod qid-om
  // LISTA, pa bi popis samo s vrha popisa izbacio sve odgovore iz retka.
  const questionIds = collectQuestionIds(publicQs)
  const answers = pickKnown(body.answers, questionIds)
  const qTimes = pickKnown(sentQTimes, questionIds, asQTime)
  const submission = { userId: user.id, subject, examKey, attemptId, examMode, answers, qTimes, durationSec }

  /** Tajni store se čita tek kad je jasno da se doista ocjenjuje. */
  const loadSecretsOrFail = async () => {
    const secrets = await adapter.loadSecrets(examKey)
    if (secrets) return secrets
    console.error(`[sim/grade] ${subject}/${examKey}: nema tajnog storea, ocjenjivanje nije moguće.`)
    return null
  }
  if (biology) {
    return gradeBiology({ db: supabase, submission, version, exam, adapter, publicQs, paid, loadSecretsOrFail })
  }

  function attachReview(result, secrets, ids = questionIds) {
    addReview(result, secrets, ids)
    noteAwarded(subject, examKey, result)
  }

  function addReview(result, secrets, ids) {
    result.officialAnswers = officialAnswers(result.scores, secrets)
    if (!paid || !OFFICIAL_SUBJECTS.includes(subject)) return
    const allowed = adapter.allowedExamKeys(tier)
    if (allowed && !new Set(allowed).has(examKey)) return
    result.details = Object.fromEntries(ids.map(id => [id, Object.fromEntries(
      Object.entries(secrets[id] ?? {}).filter(([field]) => ['sol','exp','why','steps','distraktori'].includes(field))
    )]))
  }

  // Rješenja se u vježbi otvaraju tek nakon prve predaje tog ispita. Službeni
  // zapis se čita iz baze pri svakom zahtjevu; klijent o tome ne odlučuje.
  const official = await officialResult(supabase, user.id, subject, examKey, OFFICIAL_COLUMNS)
  if (official.error) return fail('Predaja nije potvrđena.', 503)
  const unlocked = !!official.data

  // Prije prve predaje vježba ne govori ništa o pojedinom zadatku. Besplatna
  // vježba obuhvaća samo prva tri zadatka, pa bi ih i ukupan rezultat otkrio.
  const locked = !examMode && !unlocked
  if (locked && (!paid || body.checkOnly === true)) {
    return NextResponse.json({ awaitingSubmission: true }, { headers: HEADERS })
  }

  function preparePractice(result, secrets, ids) {
    if (locked) result.awaitingSubmission = true
    else if (paid) attachReview(result, secrets, ids)
    return result
  }

  // Jedan službeni redak po ispitu. Jedinstveni indeks vrijedi i između
  // instanci. Dvotočka je izvan skupa dopuštenih klijentskih identifikatora.
  const officialId = 'exam:' + subject + ':' + examKey
  if (examMode) submission.attemptId = officialId
  if (!examMode && (!paid || body.checkOnly === true) && OFFICIAL_SUBJECTS.includes(subject)) {
    const limit = await checkRateLimit(user.id, 'sim-preview:' + subject, 1000)
    if (limit.limited) return fail('Pričekaj prije sljedeće provjere.', 429)
    const single = body.checkOnly === true
    const available = paid ? publicQs : publicQs.slice(0, FREE_LIMIT)
    const preview = single ? available.filter(q => Object.hasOwn(answers, q.id)) : available
    if (single && preview.length !== 1) return fail('Predaj jedan odgovor.', 400)
    const secrets = await loadSecretsOrFail()
    if (!secrets) return fail('Provjera nije dostupna.', 503)
    const result = await scoreAnswers(preview, secrets, answers)
    if (paid) preparePractice(result, secrets, [preview[0].id])
    return NextResponse.json(buildBody(result, paid), { headers: HEADERS })
  }

  // Otisak predaje: isti attemptId s istim odgovorima na bilo kojoj instanci.
  const replayKey = `sim-grade-attempt:${subject}:${examKey}:${attemptId}:${answersFingerprint(answers)}`

  /**
   * Odgovor kad službeni zapis već postoji. Ponovljen zahtjev iste predaje (npr.
   * nakon prekida mreže) vraća izvorni rezultat; sve ostalo je vježba bez novog
   * službenog retka.
   */
  async function gradeAfterOfficial(saved, secrets) {
    const result = await scoreAnswers(publicQs, secrets, answers)
    const same = answersFingerprint(saved.answers ?? {}) === answersFingerprint(answers)
    if (!same || !(await wasSubmitted(user.id, replayKey))) result.repeated = true
    else restoreSaved(result, saved)
    attachReview(result, secrets)
    writeAttemptCache(cacheKey, result)
    return NextResponse.json(buildBody(result, paid), { headers: HEADERS })
  }

  /** Ista predaja vraća spremljeni rezultat, i kad je ključ u međuvremenu ispravljen. */
  function restoreSaved(result, saved) {
    const scores = isPlainObject(saved.question_results) ? saved.question_results : result.scores
    // Baza ocjenu čuva kao tekst.
    const grade = typeof result.grade === 'number' ? Number(saved.grade) : saved.grade
    const unchanged = saved.correct === result.cor && saved.total === result.total
      && saved.pct === clampPct(result.pct) && grade === (result.grade ?? null)
      && stableStringify(scores) === stableStringify(result.scores)
    if (unchanged) return
    Object.assign(result, { pct: saved.pct, grade, cor: saved.correct, total: saved.total, scores,
      topicBreakdown: saved.topic_breakdown ?? {}, bodovi: null, ...adapter.savedTotals?.(saved, exam.meta) })
    // Čestice pojedinog para nisu spremljene, a ponovno izračunate ne bi odgovarale zbroju.
    delete result.parts
  }

  const prior = examMode ? official.data
    : await findPriorAttempt(supabase, user.id, subject, examKey, attemptId)
  if (prior) {
    const secrets = await loadSecretsOrFail()
    if (!secrets) return fail('Ispit se trenutačno ne može ocijeniti.', 500)
    if (examMode) return gradeAfterOfficial(prior, secrets)
    const replay = preparePractice(await scoreAnswers(publicQs, secrets, prior.answers ?? {}), secrets)
    return NextResponse.json(buildBody(replay, paid), { headers: HEADERS })
  }

  if (locked) {
    const secrets = await loadSecretsOrFail()
    if (!secrets) return fail('Ispit se trenutačno ne može ocijeniti.', 500)
    const { scores } = await scoreAnswers(publicQs, secrets, answers)
    const missing = countUnanswered(publicQs, scores, answers)
    if (missing) {
      return fail(`Prije prve predaje ispita rezultat vježbe dostupan je tek kad odgovoriš na sve zadatke. Bez potpunog odgovora: ${missing}.`, 422)
    }
  }

  // Razmak od 60 s ide PRIJE otiska pokušaja, i to je bitno.
  //
  // Predaja odbijena razmakom NIJE dovršen pokušaj: nije ocijenjena i nije
  // upisana. Kad bi otisak bio zauzet prije ove provjere, klijentov ponovni
  // pokušaj (isti attemptId, isti odgovori) prepoznao bi se kao ponavljanje i
  // vratio rezultat BEZ upisa — korisnik bi ocjenu vidio na ekranu, a u
  // sim_progressu (napredak, percentil) je ne bi bilo. Ovako ponovni pokušaj
  // nakon isteka razmaka prolazi kao prvi: ocijeni se i upiše.
  const limit = await checkRateLimit(user.id, `sim-grade:${subject}:${examKey}`, GRADE_MIN_INTERVAL_MS)
  if (limit.limited) {
    return fail(
      `Predaja je moguća svakih ${Math.round(GRADE_MIN_INTERVAL_MS / 1000)} s. Pokušaj ponovno za ${limit.retryAfterSec} s.`,
      429,
      { 'Retry-After': String(limit.retryAfterSec) },
    )
  }

  // Otisak vrijedi kroz instance.
  // Prvi poziv koji je prošao razmak "zauzme" ga (RPC je atomičan), pa ga svaki
  // sljedeći prepozna kao ponavljanje — mrežni retry tako ne stvara drugi redak
  // ni na drugoj instanci (gdje in-memory keš ne pomaže) i ne troši mjesto u
  // budžetu. Rezultat je čista funkcija (ispit, odgovori), pa ponavljanje ne
  // otkriva nijedan novi bit.
  const replay = await checkRateLimit(user.id, replayKey, DAY_MS)
  // Dok rješenja nisu otvorena, ni ponavljanje ne zaobilazi dnevni budžet.
  if (replay.limited && !examMode && unlocked) {
    const secrets = await loadSecretsOrFail()
    if (!secrets) return fail('Ispit se trenutačno ne može ocijeniti.', 500)
    const result = preparePractice(await scoreAnswers(publicQs, secrets, answers), secrets)
    // Bez upisa: redak je upisao prvi poziv (ili ga je odbio budžet, pa ga ovaj
    // ponovljeni pokušaj ne smije stvoriti mimo budžeta).
    return NextResponse.json(buildBody(result, paid), { headers: HEADERS })
  }

  // Budžet je zaštita od pogađanja rješenja. Ne treba onome tko ih smije vidjeti
  // (plaćeni plan nakon prve predaje) ni za prvu predaju plaćenog plana, koja je
  // jedna; vježba prije predaje troši ga na svim planovima.
  const budget = paid && (examMode || unlocked)
    ? { ok: true }
    : await consumeBudgetSlot(user.id, subject, examKey, examMode)
  if (!budget.ok) {
    return fail(
      examMode
        ? `Iskorišten je dnevni budžet od ${GRADE_DAILY_BUDGET} ocijenjenih predaja za ovaj ispit. Pokušaj ponovno sutra.`
        : `Iskorišten je dnevni budžet od ${GRADE_PRACTICE_BUDGET} ocijenjenih vježbanja za ovaj ispit. Simulacija s timerom i dalje je moguća.`,
      429,
      { 'Retry-After': String(budget.retryAfterSec) },
    )
  }

  const secrets = await loadSecretsOrFail()
  if (!secrets) return fail('Ispit se trenutačno ne može ocijeniti.', 500)

  const result = await scoreAnswers(publicQs, secrets, answers)
  // Stupce rezultata v2 daje samo canonical adapter. Ishod po zadatku upisuje svaki
  // službeni ispit, da se ista predaja vrati i nakon ispravka ključa.
  const extras = progressExtras(result)
  if (examMode && isPlainObject(result.scores)) extras.question_results = result.scores

  // Potvrđeni zapis smije upisati samo poslužitelj, pa ide servisnim ključem.
  const row = { ...buildProgressRow(submission, exam, result, extras), source: 'ispit', verified: true }
  // Učenik svoj zapis smije čitati, pa ni on ne nosi rezultat po temama.
  if (locked) row.topic_breakdown = {}
  const insertError = await saveVerified(row, Object.keys(extras))
  if (insertError && insertError.code !== UNIQUE_VIOLATION) {
    console.error(`[sim/grade] ${subject}/${examKey}: rezultat nije upisan.`, insertError)
    // Preglednik vježbu nakon predaje upisuje kao nepotvrđen zapis, a prije nje javlja.
    result.serverSaved = false
  }
  if (insertError && examMode) {
    if (insertError.code === UNIQUE_VIOLATION) {
      // Istodobna predaja već je upisala službeni rezultat.
      const first = await officialResult(supabase, user.id, subject, examKey, OFFICIAL_COLUMNS)
      if (first.data) return gradeAfterOfficial(first.data, secrets)
    }
    return fail('Predaja nije potvrđena. Pokušaj ponovno.', 503)
  }
  if (examMode) {
    attachReview(result, secrets)
    writeAttemptCache(cacheKey, result)
  } else preparePractice(result, secrets)

  return NextResponse.json(buildBody(result, paid), { headers: HEADERS })
}
