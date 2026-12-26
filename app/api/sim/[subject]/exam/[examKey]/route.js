import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getUserTier } from '@/lib/billing/subscriptions'
import { normalizeTier, isPaidTier } from '@/lib/billing/getEffectiveTier'
import { asKeySet, getAdapter } from '@/lib/exam-secrets/registry'
import { countLeavesIn, mergeSecretsWithAllowance, stripQuestions } from '@/lib/exam-secrets'
import { UNLIMITED, FREE_LIMIT } from '@/lib/exam-secrets/free-policy'
import { consumeRateLimitSlots } from '@/lib/rate-limit'
import { canAccessBiologyExam, isBiologyExamAvailable, loadExamVersion } from '@/lib/discere/content-loader'
import {
  FREE_EXAM_FETCH_LIMIT,
  FREE_EXAM_FETCH_WINDOW_MS,
} from '@/lib/exam-secrets/grade-policy'

export const dynamic = 'force-dynamic'

const SUBJECT_PATTERN = /^[a-z]{2,16}$/
const EXAM_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

const HEADERS = Object.freeze({
  'Cache-Control': 'private, no-store',
  Vary: 'Cookie',
})

function fail(message, status, extraHeaders) {
  return NextResponse.json({ error: message }, { status, headers: { ...HEADERS, ...extraHeaders } })
}

/* ── keš tiera ─────────────────────────────────────────────────────────────
   Ekrani koji analiziraju cijelu banku dohvaćaju ispite POJEDINAČNO (70
   zahtjeva, 6 usporedno). Bez keša svaki od njih radi i vlastiti upit nad
   `subscriptions`, dakle 70 nepotrebnih round-tripova po ulasku u ekran.
   Prijava (auth.getUser) se ne kešira — ona je provjera identiteta i mora
   ostati po zahtjevu; kešira se samo tier, i to kratko: promjena plana vidi se
   najkasnije za TIER_TTL_MS, a keš živi po instanci funkcije. */
const TIER_TTL_MS = 60 * 1000
const TIER_CACHE_MAX = 500
const tierCache = new Map()

async function cachedTier(userId) {
  const hit = tierCache.get(userId)
  if (hit && Date.now() - hit.at < TIER_TTL_MS) return hit.tier
  const tier = normalizeTier(await getUserTier(userId))
  if (tierCache.size >= TIER_CACHE_MAX) tierCache.delete(tierCache.keys().next().value)
  tierCache.set(userId, { tier, at: Date.now() })
  return tier
}

export async function GET(request, { params } = {}) {
  const resolved = await params
  const subject = resolved?.subject ?? ''
  const examKey = resolved?.examKey ?? ''
  if (!SUBJECT_PATTERN.test(subject) || !EXAM_KEY_PATTERN.test(examKey)) {
    return fail('Neispravni parametri.', 400)
  }

  const supabase = await createClient()
  const { data: auth } = await supabase.auth.getUser()
  const user = auth?.user
  if (!user && new URL(request.url).searchParams.get('mode') !== 'practice' && ['eng','soc','mat','hrv'].includes(subject)) {
    const { guestExam } = await import('@/lib/exam-secrets/guest')
    return guestExam(request, subject, examKey)
  }
  if (!user) return fail('Prijava je obavezna.', 401)
  if (subject === 'bio' && !isBiologyExamAvailable()) return fail('Predmet nije dostupan.', 404)

  const adapter = getAdapter(subject)
  if (!adapter) return fail('Predmet nije dostupan.', 404)

  const mode = new URL(request.url).searchParams.get('mode') === 'practice' ? 'practice' : 'exam'

  const exam = await adapter.loadPublic(examKey)
  if (!exam) return fail('Ispit ne postoji.', 404)
  const version = subject === 'bio' ? await loadExamVersion(subject, examKey) : null
  if (subject === 'bio' && (!version || (exam.meta?.version && exam.meta.version !== version.contentVersion))) {
    return fail('Revizija ispita trenutno nije dostupna.', 503)
  }

  const tier = await cachedTier(user.id)
  const paid = isPaidTier(tier)
  if (subject === 'bio' && !canAccessBiologyExam(paid)) return fail('Ovaj ispit nije dostupan za tvoj paket.', 403)

  // Kvota dohvata za free: vježbanje mu nosi ključ za prvih FREE_LIMIT pitanja
  // (ODLUKA 5), pa bez stropa isti preview postaje ispis cijele banke — 70 poziva
  // = 210 punih rješenja. Plaćeni tier nije ograničen: ekrani nad cijelom bankom
  // rade 70 dohvata odjednom i to im je zadano ponašanje.
  if (!paid) {
    const quota = await consumeRateLimitSlots(
      user.id,
      Array.from({ length: FREE_EXAM_FETCH_LIMIT }, (_, i) => i),
      slot => `sim-exam-get:${subject}:${slot}`,
      FREE_EXAM_FETCH_WINDOW_MS,
    )
    if (!quota.ok) {
      return fail(
        `Previše dohvata ispita u kratkom vremenu. Pokušaj ponovno za ${Math.ceil(quota.retryAfterSec / 60)} min.`,
        429,
        { 'Retry-After': String(quota.retryAfterSec) },
      )
    }
  }

  // Javni payload se čisti UVIJEK, pa i kad ga adapter već isporučuje čistog.
  // Dok traje migracija predmeta to je jedina stvar koja stoji između
  // poluprebačenog adaptera i free korisnika s ključevima u pregledniku.
  const publicQs = stripQuestions(exam.qs, adapter.publicFields)

  // Kvota i `keys` se broje po LISTOVIMA, ne po stavkama na vrhu popisa: jedna
  // canonical `passage_group` nosi pet pitanja, pa bi brojanje po vrhu od „prva
  // 3 pitanja“ tiho napravilo 15. Predmeti bez djece (eng, soc) time dobivaju
  // isti rezultat kao i prije.
  const totalLeaves = countLeavesIn(publicQs)

  const allowed = asKeySet(adapter.allowedExamKeys(tier))
  const paidMayHaveKeys = paid && (allowed === null || allowed.has(examKey))
  // Biologija koristi poslužiteljsko ocjenjivanje za svaki paket.
  const allowance = mode === 'practice' && paidMayHaveKeys && subject !== 'bio' ? UNLIMITED : 0

  let qs = !paid && mode === 'practice' ? publicQs.slice(0, FREE_LIMIT) : publicQs
  let merged = 0
  if (allowance > 0) {
    const secrets = await adapter.loadSecrets(examKey)
    if (secrets) {
      const result = mergeSecretsWithAllowance(publicQs, secrets, allowance)
      qs = result.qs
      merged = result.mergedLeaves
    }
  }

  const keys = merged === 0 ? 'none' : merged >= totalLeaves ? 'full' : 'partial'

  return NextResponse.json(
    { key: exam.key ?? examKey, meta: exam.meta ?? {}, texts: exam.texts ?? {}, qs, keys, ...version },
    { headers: HEADERS },
  )
}
