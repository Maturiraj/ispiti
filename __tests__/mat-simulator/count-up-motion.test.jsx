// @vitest-environment happy-dom
import React from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { CountUp } from '@/components/simulator/mat/viz/charts'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('stops counting when reduced motion is enabled while the result is visible', () => {
  const query = new EventTarget()
  query.matches = false
  vi.stubGlobal('matchMedia', () => query)
  const callbacks = new Map()
  let frame = 0
  vi.stubGlobal('requestAnimationFrame', cb => { callbacks.set(++frame, cb); return frame })
  vi.stubGlobal('cancelAnimationFrame', id => callbacks.delete(id))
  const view = render(<CountUp to={85} suffix="%" />)
  expect(view.container.textContent).toBe('0%')
  expect(callbacks.size).toBe(1)
  act(() => { query.matches = true; query.dispatchEvent(new Event('change')) })
  expect(view.container.textContent).toBe('85%')
  expect(callbacks.size).toBe(0)
  view.rerender(<CountUp to={91} suffix="%" />)
  expect(view.container.textContent).toBe('91%')
  expect(callbacks.size).toBe(0)
})
