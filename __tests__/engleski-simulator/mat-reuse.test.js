// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement as e, useState } from 'react'
import { afterEach, expect, it } from 'vitest'
import { MatQ } from '@/components/engleski-simulator/components/SimSharedUI'

afterEach(cleanup)

function solve(items, rights, picks) {
  let current
  function Host() {
    const [answer, setAnswer] = useState({})
    current = answer
    return e(MatQ, { q: { id: 'm', type: 'mat', items, rights }, a: answer, setA: setAnswer, rev: false })
  }
  render(e(Host))
  for (const [item, right] of picks) {
    fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + item) }))
    fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + right) }))
  }
  return current
}

it('isti odgovor vrijedi za više stavki kad je stavki više nego odgovora', () => {
  expect(solve(['prva', 'druga', 'treća'], ['X', 'Y'], [['prva', 'X'], ['druga', 'Y'], ['treća', 'X']]))
    .toEqual({ prva: 'X', druga: 'Y', treća: 'X' })
})

it('inače se odgovor premješta na novu stavku', () => {
  expect(solve(['prva', 'druga'], ['X', 'Y'], [['prva', 'X'], ['druga', 'X']])).toEqual({ prva: '', druga: 'X' })
})
