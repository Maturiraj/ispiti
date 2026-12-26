import 'server-only'

/**
 * Je li na zadatak dan potpun i moguć odgovor. Ukupan rezultat vježbe prije prve
 * predaje daje se samo za cijeli ispit: uz jedan odgovoren zadatak, ili uz
 * namjerno nemoguće odgovore na ostale, ukupan bi rezultat otkrio rješenje.
 */
export function isAnswered(question, value) {
  const letters = Array.isArray(question?.opts) ? question.opts.map((_, i) => String.fromCharCode(65 + i)) : null
  if (question?.type === 'ms') {
    return Array.isArray(value) && new Set(value).size === value.length
      && value.length === (question.nsel ?? 2) && value.every(item => letters?.includes(item))
  }
  // Desna strana povezivanja je u `rights` (engleski) ili `opts` (sociologija).
  const right = question?.rights ?? question?.opts
  if (Array.isArray(question?.items) && Array.isArray(right)) {
    if (!value || typeof value !== 'object') return false
    const clean = text => String(text ?? '').trim()
    const given = new Map(Object.entries(value).map(([key, item]) => [clean(key), clean(item)]))
    const rights = new Set(right.map(clean))
    return question.items.every(item => rights.has(given.get(clean(item))))
  }
  if (letters?.length && question.type !== 'fb') return letters.includes(value)
  return filled(value)
}

function filled(value) {
  if (typeof value === 'string') return value.trim() !== ''
  if (typeof value === 'number' || typeof value === 'boolean') return true
  if (!value || typeof value !== 'object') return false
  const items = Object.values(value)
  return items.length > 0 && items.every(filled)
}

/** Broj automatski ocijenjenih zadataka (`scores` je true ili false) bez potpunog odgovora. */
export function countUnanswered(questions, scores, answers) {
  let missing = 0
  const visit = question => {
    if (Array.isArray(question.children)) question.children.forEach(visit)
    if (typeof scores?.[question.id] === 'boolean' && !isAnswered(question, answers[question.id])) missing += 1
  }
  questions.forEach(visit)
  return missing
}
