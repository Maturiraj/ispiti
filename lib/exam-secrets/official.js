import 'server-only'

// Samo kratke vrijednosti za prikaz. Nikad ne serializirati cijeli objekt rješenja.
function display(value) {
  if (Array.isArray(value)) return value.map(display).filter(Boolean).join(' · ')
  if (value && typeof value === 'object') {
    return [display(value.l ?? value.left), display(value.r ?? value.right)].filter(Boolean).join(' → ')
  }
  return value == null ? '' : String(value)
}

/** `preferAnswer`: službeni zapis `sol.ans` ima prednost pred popisom priznatih zapisa `sol.alt`. */
export function officialAnswers(scores, secrets, { preferAnswer = false } = {}) {
  const values = []
  for (const [id, score] of Object.entries(scores ?? {})) {
    const { sol, answer } = secrets[id] ?? {}
    // Zadatak koji se ne ocjenjuje automatski: učenik svoj odgovor uspoređuje sam.
    if (typeof score !== 'boolean') {
      const reference = display(sol?.ans ?? sol?.ex)
      if (reference) values.push([id, reference])
      continue
    }
    const text = display(sol?.cl ?? sol?.cls ?? (sol?.alt?.length && !(preferAnswer && sol.ans) ? sol.alt : sol?.ans) ?? sol?.pairs ??
      answer?.officialText ?? answer?.correct ?? answer?.accepted ?? answer?.pairs ?? answer?.order)
    if (text) values.push([id, text])
  }
  return Object.fromEntries(values)
}
