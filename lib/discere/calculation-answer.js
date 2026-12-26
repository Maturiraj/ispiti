import { matchesNumericAnswer } from './numeric-answer.js'

// Računski zadatak iz knjižice ima „Postupak” i „Odgovor”. Sprema se kao jedan tekst,
// pa nacrt, predaja i pregled rade isto kao za svaki drugi opisni odgovor.
const MARK = '\nOdgovor: '

export function splitCalculation(value) {
  const text = typeof value === 'string' ? value : ''
  const at = text.lastIndexOf(MARK)
  return at < 0 ? { work: text, result: '' } : { work: text.slice(0, at), result: text.slice(at + MARK.length) }
}

export function joinCalculation({ work, result }) {
  return result ? `${work}${MARK}${result.replaceAll('\n', ' ')}` : work
}

/** Je li upisan službeni konačni rezultat; null kad ga zadatak nema ili nije upisan. */
export function matchesResult(response, answer) {
  const { result } = splitCalculation(response)
  return answer?.result && result.trim() ? matchesNumericAnswer(result, answer.result) : null
}
