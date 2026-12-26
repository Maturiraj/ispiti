import 'server-only'

// Samo kratke vrijednosti za prikaz. Nikad ne serializirati cijeli objekt rješenja.
function display(value) {
  if (Array.isArray(value)) return value.map(display).filter(Boolean).join(' · ')
  if (value && typeof value === 'object') {
    return [display(value.l ?? value.left), display(value.r ?? value.right)].filter(Boolean).join(' → ')
  }
  return value == null ? '' : String(value)
}

export function officialAnswers(scores, secrets) {
  const values = []
  for (const [id, score] of Object.entries(scores ?? {})) {
    if (typeof score !== 'boolean') continue
    const { sol, answer } = secrets[id] ?? {}
    const text = display(sol?.cl ?? sol?.cls ?? (sol?.alt?.length ? sol.alt : sol?.ans) ?? sol?.pairs ??
      answer?.officialText ?? answer?.correct ?? answer?.accepted ?? answer?.pairs ?? answer?.order)
    if (text) values.push([id, text])
  }
  return Object.fromEntries(values)
}
