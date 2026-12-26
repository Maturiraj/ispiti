// Vlasnik nacrta ispita. Preglednik na istom računalu dijele različiti učenici, a prva
// predaja ispita je jedina službena, pa se tuđi nacrt ne vraća i ne šalje. Nacrt bez
// vlasnika nastao je prije ovog zapisa: učenik mora potvrditi da su odgovori njegovi.

/** @param {{owner?: string|null}|null} draft */
export function isOwnDraft(draft, userId) {
  return !!draft && (draft.owner ?? null) === (userId ?? null)
}

/** Nacrt bez zapisanog vlasnika, dok je poznato tko je prijavljen. */
export function isUnownedDraft(draft, userId) {
  return !!draft && draft.owner == null && userId != null
}
