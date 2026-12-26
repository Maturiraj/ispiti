import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getUserTier } from '@/lib/billing/subscriptions'
import { normalizeTier, isPaidTier } from '@/lib/billing/getEffectiveTier'
import { isAiEndpointsEnabled } from '@/lib/config/featureFlags'
import { checkRateLimit } from '@/lib/rate-limit'
import { AI_RATE_LIMIT_MS, askSimulatorAi } from '@/lib/discere/simulator-ai'
import { getAdapter } from '@/lib/exam-secrets/registry'
import { countWords, MAX_TEXT, MIN_WORDS, readReview, writingPrompt } from '@/lib/exam-secrets/hrv-writing'

export const dynamic = 'force-dynamic'

const ESSAY_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const HEADERS = Object.freeze({ 'Cache-Control': 'private, no-store', Vary: 'Cookie' })
const fail = (error, status, extra) => NextResponse.json({ error }, { status, headers: { ...HEADERS, ...extra } })

/**
 * Predaja eseja ili sažetka. Učenik šalje svoj tekst; model-ključ (Standard i Pro) ili AI
 * ocjenu (`review: true`, samo Pro) dobiva tek uz predani tekst. Kriteriji i uputa za AI
 * nikad ne izlaze. Tekst se ne sprema.
 */
export async function POST(request, { params } = {}) {
  const { subject = '', essayKey = '' } = (await params) ?? {}
  if (!ESSAY_KEY_PATTERN.test(essayKey)) return fail('Neispravni parametri.', 400)

  const supabase = await createClient()
  const { data: auth } = await supabase.auth.getUser()
  if (!auth?.user) return fail('Prijava je obavezna.', 401)

  const adapter = getAdapter(subject)
  if (!adapter?.loadWriting) return fail('Predmet nije dostupan.', 404)

  const body = await request.json().catch(() => null)
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  const review = body?.review === true
  const tier = normalizeTier(await getUserTier(auth.user.id))
  if (!isPaidTier(tier)) return fail('Model-ključ dostupan je od Standard plana.', 403)
  if (review && tier !== 'pro') return fail('AI ocjena dostupna je uz Pro plan.', 403)

  const task = await adapter.loadWriting(essayKey)
  if (!task || (!review && !task.source.ocjenaKljuc)) return fail('Zadatak ne postoji.', 404)
  if (text.length > MAX_TEXT) return fail('Tekst je predugačak.', 400)
  if (countWords(text) < MIN_WORDS) return fail(`Napiši najmanje ${MIN_WORDS} riječi.`, 422)

  // Model-ključ nose samo eseji; smjernice sažetka ujedno su i ključ.
  const { ocjenaKljuc } = task.source
  if (!review) return NextResponse.json({ key: essayKey, ocjenaKljuc }, { headers: HEADERS })

  if (!isAiEndpointsEnabled()) return fail('AI je privremeno nedostupan.', 503)
  const { limited, retryAfterSec } = await checkRateLimit(auth.user.id, 'ai-simulator', AI_RATE_LIMIT_MS)
  if (limited) return fail('Pričekaj malo prije sljedeće AI ocjene.', 429, { 'Retry-After': String(retryAfterSec) })
  try {
    const response = await askSimulatorAi({
      userId: auth.user.id, tier, maxTokens: 1000,
      messages: [{ role: 'user', content: writingPrompt(task, text) }],
    })
    let result
    try { result = readReview(task, response?.content?.[0]?.text, text) }
    catch { return fail('AI je vratio neočekivani format. Pokušaj ponovo.', 502) }
    return NextResponse.json({ key: essayKey, ocjenaKljuc, review: result }, { headers: HEADERS })
  } catch (error) {
    if (error?.code === 'AI_BUDGET_EXCEEDED') return fail('Iskorišten je AI budžet.', 429)
    console.error('[sim/essay] AI ocjena nije uspjela.', error?.status ?? error?.code ?? error?.name)
    return fail('AI trenutno nije dostupan. Pokušaj ponovno.', 503)
  }
}
