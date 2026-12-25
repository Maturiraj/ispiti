// @vitest-environment happy-dom
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const mocks = vi.hoisted(() => ({
  loadSubjectIndex: vi.fn(),
  loadExam: vi.fn(),
  saveCanonicalSimResult: vi.fn(),
  useAuth: vi.fn(),
  submitGrade: vi.fn(),
}))

vi.mock('@/lib/discere/content-loader', () => ({
  loadSubjectIndex: mocks.loadSubjectIndex,
  loadExam: mocks.loadExam,
}))
vi.mock('@/lib/discere/progress', () => ({
  saveCanonicalSimResult: mocks.saveCanonicalSimResult,
}))
vi.mock('@/lib/discere/grade-client', async (importOriginal) => ({
  ...(await importOriginal()),
  submitGrade: mocks.submitGrade,
}))
vi.mock('@/lib/hooks/useAuth', () => ({
  useAuth: mocks.useAuth,
}))

import GenericSubjectApp from '@/components/discere/common/GenericSubjectApp'

const fakeExam = {
  meta:{ subject:'kem', key:'2026_ljeto', label:'Ljetni rok 2026.', level:null, durationSec:600, questionCount:1, maxPoints:1 },
  questions:[{
    id:'1', type:'mc', prompt:'Pitanje?', points:1, topic:'stanica', sourceRef:{task:'1'}, assets:[], explanation:null,
    options:[{id:'A',text:'A'},{id:'B',text:'B'}], answer:{kind:'choice',correct:['B'],source:'official'},
  }],
}

describe('GenericSubjectApp', () => {
  afterEach(cleanup)
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mocks.loadSubjectIndex.mockResolvedValue({
      subject:'kem',
      exams:[{ key:'2026_ljeto', year:2026, season:'ljeto', label:'Ljetni rok 2026.', durationSec:600, questionCount:1, maxPoints:1, qaStatus:'verified' }],
    })
    mocks.loadExam.mockResolvedValue(fakeExam)
    mocks.saveCanonicalSimResult.mockResolvedValue({ saved:true })
    mocks.useAuth.mockReturnValue({ user:{ id:'u1' }, isPro:false, isPaid:false, loading:false })
  })

  async function finishExam(subject) {
    render(<GenericSubjectApp subject={subject} />)
    const examButton = await screen.findByRole('button', { name:/Ljetni rok 2026/i })
    await userEvent.click(examButton)
    await screen.findByRole('heading', { name: 'Pitanje?' })
    await userEvent.click(screen.getByLabelText('B'))
    await userEvent.click(screen.getByRole('button', { name:'Predaj ispit' }))
    await userEvent.click(screen.getByRole('button', { name:'Potvrdi predaju' }))
  }

  it('persists the canonical result after submission', async () => {
    render(<GenericSubjectApp subject={{ id:'kem', name:'Kemija' }} />)

    const examButton = await screen.findByRole('button', { name:/Ljetni rok 2026/i })
    await userEvent.click(examButton)
    await screen.findByRole('heading', { name: 'Pitanje?' })
    await userEvent.click(screen.getByLabelText('B'))
    await userEvent.click(screen.getByRole('button', { name:'Predaj ispit' }))
    await userEvent.click(screen.getByRole('button', { name:'Potvrdi predaju' }))

    await waitFor(() => expect(mocks.saveCanonicalSimResult).toHaveBeenCalledTimes(1))
    expect(mocks.saveCanonicalSimResult.mock.calls[0][0]).toMatchObject({
      subject:'kem', examKey:'2026_ljeto', earnedPoints:1, maxPoints:1, percent:100,
    })
  })

  it('discards the previous exam when the selected subject changes', async () => {
    const view = render(<GenericSubjectApp subject={{ id:'kem', name:'Kemija' }} />)
    await userEvent.click(await screen.findByRole('button', { name:/Ljetni rok 2026/i }))
    await screen.findByRole('heading', { name:'Pitanje?' })
    mocks.loadSubjectIndex.mockResolvedValue({ subject:'bio', exams:[] })
    view.rerender(<GenericSubjectApp subject={{ id:'bio', name:'Biologija' }} />)
    await screen.findByText(/Discere · Biologija/)
    expect(screen.queryByRole('heading', { name:'Pitanje?' })).toBeNull()
  })

  it('locks the results review for a free user on a freeExam subject', async () => {
    await finishExam({ id:'kem', name:'Kemija', freeExam:true })

    expect(screen.getByText(/otključaj razradu/i)).toBeTruthy()
    expect(screen.queryByRole('heading', { name:'Pregled odgovora' })).toBeNull()
  })

  it('shows the full results review for a standard user on a freeExam subject', async () => {
    mocks.useAuth.mockReturnValue({ user:{ id:'u1' }, isPro:false, isPaid:true, loading:false })
    await finishExam({ id:'kem', name:'Kemija', freeExam:true })

    expect(screen.getByRole('heading', { name:'Pregled odgovora' })).toBeTruthy()
    expect(screen.queryByText(/otključaj razradu/i)).toBeNull()
  })

  describe('biologija, ocjenjivanje na poslužitelju', () => {
    const biologija = { id:'bio', name:'Biologija' }
    const { answer, explanation, ...publicQuestion } = fakeExam.questions[0]
    const publicExam = {
      revision:'sha256:test', contentVersion:'v1',
      meta:{ ...fakeExam.meta, subject:'bio' }, questions:[publicQuestion],
    }
    const saved = attempt => ({
      serverSaved:true, attemptId:attempt.attemptId, revision:attempt.revision, contentVersion:attempt.contentVersion,
      pct:100, grade:5, scores:{ 1:true }, review:{ manual:{} },
      summary:{ earnedPoints:1, maxPoints:1, autoPossiblePoints:1, manualPossiblePoints:0, manualPending:0, unanswered:[] },
    })

    it('sends the answers to the server and shows only its confirmed result', async () => {
      mocks.loadExam.mockResolvedValue(publicExam)
      mocks.submitGrade.mockImplementation(async (_subject, attempt) => saved(attempt))
      await finishExam(biologija)

      expect(await screen.findByText('Rezultat je spremljen.')).toBeTruthy()
      expect(mocks.submitGrade).toHaveBeenCalledTimes(1)
      expect(mocks.submitGrade.mock.calls[0]).toMatchObject(['bio', {
        examKey:'2026_ljeto', revision:'sha256:test', contentVersion:'v1', examMode:true, answers:{ 1:'B' },
      }])
      expect(mocks.saveCanonicalSimResult).not.toHaveBeenCalled()
    })

    it('does not show a result the server has not confirmed', async () => {
      mocks.loadExam.mockResolvedValue(publicExam)
      mocks.submitGrade.mockImplementation(async (_subject, attempt) => ({ ...saved(attempt), serverSaved:false }))
      await finishExam(biologija)

      expect(await screen.findByRole('button', { name:'Ponovno pošalji istu predaju' })).toBeTruthy()
      expect(screen.queryByText('Rezultat je spremljen.')).toBeNull()
    })

    it('refuses an exam without a confirmed revision', async () => {
      mocks.loadExam.mockResolvedValue({ ...publicExam, revision:undefined })
      render(<GenericSubjectApp subject={biologija} />)
      await userEvent.click(await screen.findByRole('button', { name:/Ljetni rok 2026/i }))

      expect(await screen.findByText(/nedostaje potvrđena revizija/i)).toBeTruthy()
    })
  })
})
