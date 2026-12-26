// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { createElement as e } from 'react'
import { afterEach, expect, it } from 'vitest'
import { AnswerHelper, ProAnswerHelper } from '@/components/engleski-simulator/components/SimSharedUI'

const q = { id: '1', type: 'sa', q: 'Zadatak', sol: { ans: 'Primjer' } }
afterEach(cleanup)

it('bez Pro plana nudi se plan, a AI se ne može pozvati', () => {
  render(e(AnswerHelper, { q, show: true }))
  expect(screen.getByText(/Otključaj AI uz Pro/).getAttribute('href')).toBe('/pro?plan=pro')
  expect(screen.queryByText(/AI objašnjenje/)).toBeNull()
})

it('uz Pro je AI objašnjenje dostupno', () => {
  render(e(ProAnswerHelper, { q, show: true }))
  expect(screen.getByText(/AI objašnjenje/)).toBeTruthy()
})
