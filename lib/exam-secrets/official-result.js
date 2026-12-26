import 'server-only'

/**
 * Prvi službeni rezultat učenika na ispitu. Čita samo zapis koji je potvrdio
 * poslužitelj (`verified`); redak koji je upisao preglednik ovdje ne postoji.
 * Jedinstveni indeks u bazi dopušta najviše jedan takav zapis.
 */
export function officialResult(db, userId, subject, examKey, columns = 'id') {
  return db.from('sim_progress').select(columns)
    .eq('user_id', userId).eq('subject', subject).eq('exam_key', examKey)
    .eq('source', 'ispit').eq('exam_mode', true).eq('verified', true)
    .maybeSingle()
}
