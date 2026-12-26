import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getUserTier } from '@/lib/billing/subscriptions'
import { normalizeTier, isPaidTier } from '@/lib/billing/getEffectiveTier'
import { getAdapter } from '@/lib/exam-secrets/registry'

export const dynamic = 'force-dynamic'

const ESSAY_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const HEADERS = Object.freeze({ 'Cache-Control': 'private, no-store', Vary: 'Cookie' })
const fail = (error, status) => NextResponse.json({ error }, { status, headers: HEADERS })

/** Model-ključ eseja (Standard i Pro). Sučelje ga traži tek kad učenik završi pisanje. */
export async function GET(_request, { params } = {}) {
  const { subject = '', essayKey = '' } = (await params) ?? {}
  if (!ESSAY_KEY_PATTERN.test(essayKey)) return fail('Neispravni parametri.', 400)

  const supabase = await createClient()
  const { data: auth } = await supabase.auth.getUser()
  if (!auth?.user) return fail('Prijava je obavezna.', 401)

  const adapter = getAdapter(subject)
  if (!adapter?.loadEssayKey) return fail('Predmet nije dostupan.', 404)
  if (!isPaidTier(normalizeTier(await getUserTier(auth.user.id)))) {
    return fail('Model-ključ dostupan je od Standard plana.', 403)
  }

  const ocjenaKljuc = await adapter.loadEssayKey(essayKey)
  if (!ocjenaKljuc) return fail('Esej ne postoji.', 404)
  return NextResponse.json({ key: essayKey, ocjenaKljuc }, { headers: HEADERS })
}
