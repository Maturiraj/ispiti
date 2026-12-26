import 'server-only'

/**
 * Zadaci za koje je NCVVO bod priznao svim pristupnicima. Upisane su samo opće
 * odluke; prilagodbe tiska i prijevodi za manjine vrijede samo za te inačice.
 * Popis odluka s poveznicama: Maturiraj/podaci, Odluke-bodovanje.csv.
 */
export const AWARDED = Object.freeze({
  hrv: {
    '2012_ljeto_A': ['4', '18', '23', '35', '39'], // KLASA 080-01/12-01/192
    '2012_ljeto_B': ['16', '18', '22'], // KLASA 080-01/12-01/192
    '2013_ljeto_A': ['27'], // KLASA 080-01/13-01/309
    '2014_jesen_B': ['72'], // KLASA 080-01/14-01/326
    '2015_ljeto_A': ['35'], // KLASA 080-01/15-01/53
  },
  mat: {
    '2023_ljeto_A': ['20'], // KLASA 029-01/23-01/134
    '2025_ljeto_B': ['27'], // KLASA 602-03/25-01/457
  },
  eng: {
    '2011_ljeto': ['r7'], // KLASA 080-01/11-01/92
    vis_2013_ljeto: ['l25'], // KLASA 080-01/13-01/302
  },
})

export const AWARDED_NOTE = 'Bod je priznat svima odlukom NCVVO-a.'

export function awardedIds(subject, examKey) {
  return AWARDED[subject]?.[examKey] ?? []
}

function correctAnswer(sol) {
  if (sol?.cl !== undefined) return sol.cl
  if (sol?.pairs) return Object.fromEntries(sol.pairs.map(pair => [pair.l, pair.r]))
  return [sol?.alt ?? sol?.ans].flat()[0]
}

/**
 * Odgovori za bodovanje: uz priznati zadatak stoji točan odgovor, pa ga svaki
 * predmet boduje svojim pravilom. Učenikov spremljeni odgovor se ne mijenja.
 */
export function withAwarded(subject, examKey, secrets, answers) {
  const ids = awardedIds(subject, examKey)
  if (!ids.length) return answers
  return { ...answers, ...Object.fromEntries(ids.map(id => [id, correctAnswer(secrets[id]?.sol)])) }
}

/** Kratka napomena učeniku, u službenom odgovoru i u razradi. */
export function noteAwarded(subject, examKey, result) {
  for (const id of awardedIds(subject, examKey)) {
    if (result.officialAnswers) result.officialAnswers[id] = [result.officialAnswers[id], AWARDED_NOTE].filter(Boolean).join(' · ')
    if (result.details?.[id]) result.details[id].exp = [AWARDED_NOTE, result.details[id].exp].filter(Boolean).join(' ')
  }
}
