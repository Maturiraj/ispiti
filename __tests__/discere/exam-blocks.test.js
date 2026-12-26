import { describe, expect, it } from 'vitest'
import { blockRange, currentBlock, nextBlock, startBlocks } from '../../lib/discere/exam-blocks.js'

const MIN = 60_000
const blocks = [{ minutes: 10, questionIds: ['a', 'b'] }, { minutes: 5, questionIds: ['c'] }, { minutes: 5, questionIds: ['d'] }]

describe('vremenski dijelovi ispita', () => {
  it('nakon osvježavanja preskače istekle dijelove bez vraćanja vremena', () => {
    const start = startBlocks(blocks, 0)
    expect(currentBlock(blocks, start, 9 * MIN)).toEqual({ index: 0, endsAt: 10 * MIN })
    expect(currentBlock(blocks, start, 16 * MIN)).toEqual({ index: 2, endsAt: 20 * MIN })
    expect(currentBlock(blocks, start, 99 * MIN)).toEqual({ index: 2, endsAt: 20 * MIN })
  })

  it('ranije završen dio odmah pokreće vrijeme sljedećega', () => {
    expect(nextBlock(blocks, startBlocks(blocks, 0), 4 * MIN)).toEqual({ index: 1, endsAt: 9 * MIN })
  })

  it('određuje zadatke dijela', () => {
    expect(blockRange(['a', 'b', 'c', 'd'].map(id => ({ id })), blocks[0])).toEqual({ first: 0, last: 1 })
  })
})
