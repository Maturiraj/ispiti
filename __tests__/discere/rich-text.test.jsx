// @vitest-environment happy-dom
import React from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import RichText from '@/components/discere/common/RichText'
import { plainText, richTextErrors } from '@/lib/discere/rich-text'

describe('tekst zadatka s formulama', () => {
  it('crta razlomak, indeks i izotop kao MathML', () => {
    const { container } = render(<RichText text={'Omjer $\\frac{p_1}{p_2}$ i ${}^{8}\\mathrm{B}$ **ne mijenja** se.'} />)
    expect(container.querySelectorAll('math')).toHaveLength(2)
    expect(container.querySelectorAll('mfrac msub')).toHaveLength(2)
    expect(container.querySelector('msup').textContent).toBe('8')
    expect(container.querySelector('strong').textContent).toBe('ne mijenja')
  })

  it.each([
    ['$t_1<t_2$', 't₁ < t₂'],
    ['$1,3\\cdot 10^{-10}$ m', '1,3 · 10⁻¹⁰ m'],
    ['$\\frac{a+b}{2}$', '(a + b)/2'],
    ['$\\mathrm{H_2O}$', 'H₂O'],
    ['Cijena je 5 \\$', 'Cijena je 5 $'],
  ])('daje čitljiv zapis za %s', (source, expected) => expect(plainText(source)).toBe(expected))

  it.each(['$\\nepoznato$', '$\\frac{1}$', '$x_1_2$', '$x', '$a}$', '$$'])('prijavljuje neispravnu formulu %s', source => {
    expect(richTextErrors(source)).toHaveLength(1)
  })
})
