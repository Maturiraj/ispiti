import { beforeEach, expect, it, vi } from 'vitest'
import { createProgressDb, officialRow } from './_progressDb'

/** Percentil se računa samo iz zapisa koje je potvrdio poslužitelj. */
const EXAM = { subject: 'eng', exam_key: 'test' }
let db
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db.admin }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: '2' } } }) }, ...db.client('2'),
}) }))

const result = (user, pct, over = {}) => officialRow({ user_id: String(user), ...EXAM, pct, ...over })
const cohort = users => users.map(i => result(i, i * 10))
const ask = async (pct = 99) => {
  const { GET } = await import('@/app/api/discere/percentile/route')
  const response = await GET(new Request(`https://localhost/api/discere/percentile?subject=eng&examKey=test&pct=${pct}`))
  return { status: response.status, cache: response.headers.get('Cache-Control'), body: await response.json() }
}
const all = Array.from({ length: 10 }, (_, i) => i)

beforeEach(() => { vi.resetModules() })

it('koristi spremljeni postotak, ne onaj iz upita', async () => {
  db = createProgressDb({ rows: cohort(all) })
  expect((await ask()).body).toEqual({ n: 10, percentile: 20 })
})

it('nepotvrđeni zapisi, vježbe i drugi izvori ne mijenjaju percentil', async () => {
  const noise = [
    { user_id: '2', ...EXAM, pct: 100, exam_mode: true, attempt_id: 'preglednik-1' },
    ...Array.from({ length: 20 }, (_, i) => ({ user_id: `n${i}`, ...EXAM, pct: 0, exam_mode: true, attempt_id: `n-${i}` })),
    result('v1', 0, { exam_mode: false, attempt_id: 'vjezba-1' }),
    result('p1', 0, { source: 'prijemni', attempt_id: 'prijemni-1' }),
  ]
  db = createProgressDb({ rows: [...noise, ...cohort(all)] })
  expect((await ask()).body).toEqual({ n: 10, percentile: 20 })
})

it('bez vlastitog potvrđenog zapisa nema percentila ni predmemorije', async () => {
  db = createProgressDb({ rows: [...cohort(all.filter(i => i !== 2)), { user_id: '2', ...EXAM, pct: 90, exam_mode: true, attempt_id: 'preglednik-1' }] })
  const first = await ask()
  expect(first.body.percentile).toBeNull()
  expect(first.cache).toBe('private, no-store')
})

it('stranice velikog uzorka ne preskaču ni ne ponavljaju zapise', async () => {
  const rows = Array.from({ length: 2500 }, (_, i) => result(i === 0 ? '2' : `u${i}`, i === 0 ? 50 : i % 2 ? 0 : 100))
  db = createProgressDb({ rows })
  expect((await ask()).body).toEqual({ n: 2500, percentile: 50 })
})
