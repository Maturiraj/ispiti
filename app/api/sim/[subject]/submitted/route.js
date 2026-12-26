import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { OFFICIAL_SUBJECTS, officialResults } from '@/lib/exam-secrets/official-result'

export const dynamic = 'force-dynamic'

const HEADERS = Object.freeze({ 'Cache-Control': 'private, no-store', Vary: 'Cookie' })
const fail = (error, status) => NextResponse.json({ error }, { status, headers: HEADERS })

/**
 * Ključevi ispita koje je učenik službeno predao. Vježbe složene od više ispita iz
 * njega znaju što dohvatiti; pravo na rješenja i dalje provjerava ruta svakog ispita.
 */
export async function GET(_request, { params } = {}) {
  const { subject = '' } = (await params) ?? {}
  if (!OFFICIAL_SUBJECTS.includes(subject)) return fail('Predmet nije dostupan.', 404)

  const supabase = await createClient()
  const { data: auth } = await supabase.auth.getUser()
  if (!auth?.user) return fail('Prijava je obavezna.', 401)

  const { data, error } = await officialResults(supabase, auth.user.id, subject)
  if (error) return fail('Popis predanih ispita trenutno nije dostupan.', 503)
  return NextResponse.json({ keys: [...new Set((data ?? []).map(row => row.exam_key))] }, { headers: HEADERS })
}
