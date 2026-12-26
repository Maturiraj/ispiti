import 'server-only'

/** Predmeti čiji se službeni ispit predaje poslužitelju i otvara rješenja u vježbi. */
export const OFFICIAL_SUBJECTS = Object.freeze(['eng', 'soc', 'hrv', 'mat'])

/** Potvrđeni službeni zapisi učenika u jednom predmetu. */
export function officialResults(db, userId, subject, columns = 'exam_key') {
  return db.from('sim_progress').select(columns)
    .eq('user_id', userId).eq('subject', subject)
    .eq('source', 'ispit').eq('exam_mode', true).eq('verified', true)
}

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
