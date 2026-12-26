// Ispit iz više dijelova (npr. čitanje pa slušanje): svaki dio ima svoje vrijeme i
// zatvara se kad istekne ili kad ga učenik završi. Stanje je { index, endsAt }.

const blockMs = block => block.minutes * 60 * 1000

export function startBlocks(blocks, now) {
  return blocks?.length ? { index: 0, endsAt: now + blockMs(blocks[0]) } : null
}

/** Prijeđi u sljedeći dio; na zadnjem vraća isto stanje. */
export function nextBlock(blocks, state, now) {
  if (!state || state.index >= blocks.length - 1) return state
  return { index: state.index + 1, endsAt: now + blockMs(blocks[state.index + 1]) }
}

/** Preskoči istekle dijelove. Osvježavanje stranice ne vraća potrošeno vrijeme. */
export function currentBlock(blocks, state, now) {
  let current = state
  while (current && current.endsAt <= now && current.index < blocks.length - 1) {
    current = nextBlock(blocks, current, current.endsAt)
  }
  return current
}

/** Indeksi prvog i zadnjeg zadatka dijela u popisu svih zadataka ispita. */
export function blockRange(questions, block) {
  const positions = block.questionIds.map(id => questions.findIndex(question => question.id === id)).filter(index => index >= 0)
  return { first: Math.min(...positions), last: Math.max(...positions) }
}
