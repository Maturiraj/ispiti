/**
 * Dvojnik baze za testove predaje i percentila. Za razliku od običnog mocka
 * doista filtrira, sortira i straniči te provodi ono na što se rute oslanjaju:
 *   - jedinstveni indeks (user_id, attempt_id),
 *   - jedan potvrđeni ispit po (user_id, subject, exam_key),
 *   - `verified` smije upisati samo poslužitelj, a potvrđeni zapis zamjenjuje
 *     nepotvrđeni zapis istog pokušaja,
 *   - korisnik vidi samo svoje retke.
 * Pravila su prepisana iz migracije attempt_record u modulu server.
 */
const COLUMNS = new Set(['user_id', 'subject', 'exam_key', 'exam_label', 'razina', 'pct', 'grade', 'correct', 'total',
  'exam_mode', 'answers', 'q_times', 'topic_breakdown', 'error_tags', 'duration_sec', 'attempt_id', 'source', 'verified',
  'result_version', 'score_pct', 'earned_points', 'max_points', 'manual_pending', 'unanswered', 'flagged', 'question_results'])

export function createProgressDb({ rows = [], rateLimits = () => new Set(), insertError = null } = {}) {
  const table = []
  const inserts = []
  let serial = 0
  const add = row => {
    serial += 1
    table.push({ id: String(serial).padStart(6, '0'), created_at: serial, source: 'ispit', verified: false, attempt_id: null, ...row })
  }
  rows.forEach(add)

  const violation = message => ({ code: '23505', message })
  function insert(row, server) {
    inserts.push(row)
    const unknown = Object.keys(row).find(column => !COLUMNS.has(column))
    if (unknown) return { code: 'PGRST204', message: `Could not find the '${unknown}' column` }
    if (insertError) return insertError
    if (row.verified && !server) return { code: '42501', message: 'new row violates row-level security policy' }
    const sameAttempt = item => row.attempt_id != null && item.user_id === row.user_id && item.attempt_id === row.attempt_id
    if (row.verified) {
      const stale = table.findIndex(item => sameAttempt(item) && !item.verified)
      if (stale >= 0) table.splice(stale, 1)
    }
    if (table.some(sameAttempt)) return violation('sim_progress_user_attempt_uidx')
    const official = item => item.verified && item.exam_mode && (item.source ?? 'ispit') === 'ispit'
    if (official(row) && table.some(item => official(item) && ['user_id', 'subject', 'exam_key'].every(k => item[k] === row[k]))) {
      return violation('sim_progress_official_uidx')
    }
    add(row)
    return null
  }

  function client(userId) {
    const server = userId === undefined
    const from = name => {
      const filters = []
      const orders = []
      let window = null
      const read = () => {
        const source = name === 'ai_rate_limit'
          ? (server ? [...rateLimits()].map(key => ({ user_id: key.split('|')[0], route: key.slice(key.indexOf('|') + 1) })) : [])
          : table.filter(row => server || row.user_id === userId)
        const found = source.filter(row => filters.every(([column, value]) => row[column] === value))
        // Bez izričitog redoslijeda baza ga ne jamči: dvojnik vraća obrnuti.
        if (!orders.length) found.reverse()
        found.sort((a, b) => {
          for (const [column, ascending] of orders) {
            if (a[column] !== b[column]) return (a[column] < b[column] ? -1 : 1) * (ascending ? 1 : -1)
          }
          return 0
        })
        return window ? found.slice(window[0], window[1] + 1) : found
      }
      const query = {
        select: () => query,
        eq: (column, value) => { filters.push([column, value]); return query },
        order: (column, { ascending = true } = {}) => { orders.push([column, ascending]); return query },
        limit: n => { window = [0, n - 1]; return query },
        range: (start, end) => { window = [start, end]; return query },
        maybeSingle: async () => {
          const found = read()
          return found.length > 1
            ? { data: null, error: { code: 'PGRST116', message: 'više od jednog retka' } }
            : { data: found[0] ?? null, error: null }
        },
        insert: async row => ({ error: insert(row, server) }),
        then: (resolve, reject) => Promise.resolve({ data: read(), error: null }).then(resolve, reject),
      }
      return query
    }
    return { from }
  }

  return { table, inserts, client, admin: client() }
}

/** Potvrđeni ispit kakav upisuje ruta za ocjenjivanje. */
export function officialRow(row) {
  return { exam_mode: true, verified: true, source: 'ispit', attempt_id: `exam:${row.subject}:${row.exam_key}`, answers: {}, ...row }
}
