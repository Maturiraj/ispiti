// @vitest-environment happy-dom
/**
 * Službeni ispit matematike u pregledniku: predaja ide na poslužitelj, odgovori i
 * attemptId prežive neuspjeh, a vježba prije prve predaje ne otkriva ništa po zadatku.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import * as core from '@/components/simulator/MatEngineCore'
import { EXAMS } from '@/components/simulator/mat/core/exams'
import { fetchExam } from '@/components/simulator/mat/core/official'
import { AWAITING_NOTE } from '@/components/simulator/mat/core/state'

const KEY = '2019_ljeto_B'
const QS = [
  { id: '1', type: 'mc', topic: 'br', points: 1, q: 'Prvi zadatak', opts: ['a1', 'b1', 'c1', 'd1'], img: true, figure: '<svg data-slika="1"></svg>' },
  { id: '2', type: 'mc', topic: 'br', points: 1, q: 'Drugi zadatak', opts: ['a2', 'b2', 'c2', 'd2'] },
  { id: '3', type: 'sa', topic: 'geo', points: 2, q: 'Treći zadatak' },
]
const GRADE = {
  pct: 50, grade: 2, cor: 1, total: 2, xpGain: 29, bodovi: { earned: 1, total: 2 },
  scores: { 1: true, 2: false, 3: null }, officialAnswers: { 1: 'A', 2: 'B', 3: 'x=5' },
}
const DETAILS = {
  1: { sol: { cl: 'A' }, steps: [{ txt: 'Korak prvog' }] },
  2: { sol: { cl: 'B' }, steps: [{ txt: 'Korak drugog' }] },
  3: { sol: { ans: 'x=5', svg: '<svg data-slika="rj"></svg>' }, steps: [{ txt: 'Korak trećeg' }] },
}

const reply = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

let grades
let posts
let practice
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('mat_warmup_off', '1')
  posts = []
  grades = []
  practice = { keys: 'none', awaitingSubmission: true }
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (String(url).includes('/percentile')) return reply({ percentile: 61, n: 20 })
    if (String(url).endsWith('/grade')) {
      posts.push(JSON.parse(init.body))
      const next = grades.shift()
      if (next instanceof Error) throw next
      return next
    }
    return reply({ key: KEY, qs: QS, ...(String(url).includes('practice') ? practice : { keys: 'none' }) })
  }))
  core.__setExamCatalog([{ key: KEY, year: 2019, season: 'ljeto', razina: 'B', label: 'B', durationSec: 3600, questionCount: 3, locked: false }])
  core.__setSummary({ exams: { [KEY]: [{ id: 1 }, { id: 2 }, { id: 3 }] } })
  core.__setSubmittedExams([])
  core.__setExamLoader(fetchExam)
  core.__setUser('ucenik-a', async () => 'ucenik-a')
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function plan(isPaid) {
  window.dispatchEvent(new MessageEvent('message', { data: { type: 'DISCERE_CONFIG', isPro: false, isPaid, freeExam: true } }))
}
async function openExam({ practice: isPractice = false } = {}) {
  const exam = await core.loadExam(KEY, true, !isPractice)
  const onDone = vi.fn()
  const view = render(<core.Sim exam={exam} examMode={!isPractice} practice={isPractice} onExit={() => {}} onDone={onDone}
    onPracticeErrors={() => {}} userData={{ history: [] }} />)
  return { exam, onDone, ...view }
}
function answerAndSubmit(container) {
  fireEvent.click(container.querySelectorAll('.opt')[0])
  fireEvent.click(screen.getByText(/Sljedeći/))
  fireEvent.click(container.querySelectorAll('.opt')[0])
  fireEvent.click(screen.getByText(/Sljedeći/))
  fireEvent.click(screen.getByText(/Završi ispit/))
  fireEvent.click(screen.getByText(/Predaj ispit/))
}
const resume = () => JSON.parse(localStorage.getItem('mat_resume') || 'null')

describe('dohvat', () => {
  it('ispitni način ne ulazi u bazu za vježbu, oznake zadrže izvorni oblik, slika se prikaže', async () => {
    const { exam, container } = await openExam()
    expect(exam.qs.map((q) => q.id)).toEqual([1, 2, 3])
    expect(exam.qs.some((q) => 'sol' in q || 'figure' in q)).toBe(false)
    expect(EXAMS[KEY].qs).toEqual([])
    expect(container.querySelector('.fig-zoomable [data-slika="1"]')).toBeTruthy()
    expect(container.textContent).not.toContain('Provjeri')
  })

  it('vježba s rješenjima puni bazu tek kad ih poslužitelj pošalje', async () => {
    await core.loadExam(KEY)
    expect(core.isExamLoaded(KEY)).toBe(false)
    expect(core.isPracticeOpen(KEY)).toBe(false)

    practice = { keys: 'full', qs: QS.map((q) => ({ ...q, ...DETAILS[q.id] })) }
    core.__setExamCatalog([{ key: KEY, year: 2019, season: 'ljeto', razina: 'B', label: 'B', durationSec: 3600, locked: false }])
    await core.loadExam(KEY)
    expect(core.isExamLoaded(KEY)).toBe(true)
    expect(EXAMS[KEY].qs[2].sol.svgFn).toBeTypeOf('function')
  })
})

describe('predaja ispita', () => {
  it('besplatno: točno/netočno i službeni odgovori, bez postupka; percentil nakon potvrde', async () => {
    plan(false)
    grades = [reply(GRADE)]
    const { container, onDone } = await openExam()
    answerAndSubmit(container)
    expect(screen.getByText('Predajem ispit…')).toBeTruthy()
    await waitFor(() => expect(container.querySelector('.official-list')).toBeTruthy())
    const list = container.querySelector('.official-list').textContent
    expect(list).toContain('1. ✓ Točno')
    expect(list).toContain('2. ✗ Netočno')
    expect(list).toContain('Službeni odgovor: B) b2')
    expect(list).toContain('3. ✏️ Usporedi sam/a')
    expect(list).toContain('Službeni odgovor: x=5')
    expect(container.querySelector('.revlist')).toBeNull()
    expect(container.textContent).not.toContain('Korak')
    expect(container.textContent).toContain('Ocjena se odnosi na 2 od 3 zadataka.')
    await waitFor(() => expect(container.textContent).toContain('Bolji/a od 61 %'))

    expect(posts[0]).toMatchObject({ examKey: KEY, examMode: true, answers: { 1: 'A', 2: 'A' } })
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(onDone.mock.calls[0][0]).toMatchObject({ pct: 50, grade: 2, cor: 1, total: 2, xpGain: 29, serverSaved: true, repeated: false })
    expect(onDone.mock.calls[0][0].topic_breakdown).toEqual({ br: { correct: 1, total: 2, points: 2, earned: 1 } })
    expect(resume()).toBeNull()
  })

  it('plaćeno: pregled s postupkom i slikom rješenja', async () => {
    plan(true)
    grades = [reply({ ...GRADE, details: DETAILS })]
    const { container } = await openExam()
    answerAndSubmit(container)
    await waitFor(() => expect(container.querySelector('.revlist')).toBeTruthy())
    expect(container.querySelector('.official-list')).toBeNull()
    expect(container.textContent).toContain('Točno: B')
    const buttons = [...container.querySelectorAll('.revlist .ah-toggle-btn')]
    expect(buttons).toHaveLength(3)
    fireEvent.click(buttons[2])
    expect(container.querySelector('.revlist [data-slika="rj"]')).toBeTruthy()
    expect(container.textContent).toContain('Korak trećeg')
  })

  it('neuspjeh čuva odgovore i attemptId, ponovni pokušaj šalje istu predaju', async () => {
    plan(false)
    grades = [new Error('offline'), reply(GRADE)]
    const { container, onDone } = await openExam()
    answerAndSubmit(container)
    await screen.findByText('Ispit još nije predan')
    expect(onDone).not.toHaveBeenCalled()
    expect(resume()).toMatchObject({ key: KEY, answers: { 1: 'A', 2: 'A' }, attemptId: posts[0].attemptId })

    fireEvent.click(screen.getByText(/Pokušaj ponovno/))
    await waitFor(() => expect(container.querySelector('.official-list')).toBeTruthy())
    expect(posts[1]).toEqual(posts[0])
  })

  it('nastavak nakon osvježavanja predaje s istim attemptId', async () => {
    plan(false)
    grades = [reply(GRADE)]
    const exam = await core.loadExam(KEY, true, true)
    // Vrijeme je isteklo dok stranica nije bila otvorena: predaje se odmah.
    render(<core.Sim exam={exam} examMode practice={false} onExit={() => {}} onDone={() => {}} userData={{}}
      resume={{ key: KEY, examMode: true, answers: { 1: 'A' }, cur: 7, timerS: 0, attemptId: 'pokusaj-0001', user: 'ucenik-a' }} />)
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ attemptId: 'pokusaj-0001', answers: { 1: 'A' } })
  })

  it('kratko čekanje (429) ponavlja se samo', async () => {
    plan(false)
    grades = [reply({ error: 'Pričekaj.' }, 429, { 'Retry-After': '2' }), reply(GRADE)]
    const { container } = await openExam()
    vi.useFakeTimers()
    answerAndSubmit(container)
    await act(async () => { await vi.advanceTimersByTimeAsync(10) })
    expect(container.textContent).toContain('ponavlja za 2 s')
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    await act(async () => { await vi.advanceTimersByTimeAsync(1100) })
    expect(posts).toHaveLength(2)
    expect(posts[1].attemptId).toBe(posts[0].attemptId)
    expect(container.querySelector('.official-list')).toBeTruthy()
  })

  it('dugo čekanje (dnevni broj predaja) prikazuje poruku', async () => {
    plan(false)
    grades = [reply({ error: 'Pokušaj ponovno sutra.' }, 429, { 'Retry-After': '40000' })]
    const { container } = await openExam()
    answerAndSubmit(container)
    await screen.findByText('Pokušaj ponovno sutra.')
  })

  it('ponovljena predaja je vježba: bez XP-a i percentila', async () => {
    plan(false)
    grades = [reply({ ...GRADE, xpGain: 0, repeated: true })]
    const { container, onDone } = await openExam()
    answerAndSubmit(container)
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(onDone.mock.calls[0][0].repeated).toBe(true)
    expect(container.textContent).toContain('Ispit je već službeno predan')
    expect(container.textContent).not.toMatch(/\+\d+ XP/)
    expect(fetch.mock.calls.some(([url]) => String(url).includes('percentile'))).toBe(false)
  })
})

describe('nacrt pripada računu', () => {
  const draft = (extra) => ({ key: KEY, examMode: true, answers: { 1: 'A' }, cur: 0, timerS: 0, attemptId: 'pokusaj-0001', ts: Date.now(), ...extra })
  async function resumeWith(extra) {
    const exam = await core.loadExam(KEY, true, true)
    const onExit = vi.fn()
    render(<core.Sim exam={exam} examMode practice={false} onExit={onExit} onDone={() => {}} userData={{}} resume={draft(extra)} />)
    return onExit
  }

  it('novi nacrt nosi oznaku računa', async () => {
    const { container } = await openExam()
    fireEvent.click(container.querySelectorAll('.opt')[0])
    expect(resume()).toMatchObject({ user: 'ucenik-a', answers: { 1: 'A' } })
  })

  it.each([['drugog računa', 'ucenik-b', false], ['istog računa', 'ucenik-a', true], ['bez oznake', undefined, true]])(
    'nacrt %s na početnoj', (_, user, offered) => {
      localStorage.setItem('mat_razina', 'B')
      localStorage.setItem('mat_resume', JSON.stringify(draft({ user })))
      render(<core.App />)
      expect(screen.queryAllByText('Nastavi ispit')).toHaveLength(offered ? 1 : 0)
    })

  it('nepoznat račun ne preuzima označen nacrt', () => {
    core.__setUser(null)
    localStorage.setItem('mat_razina', 'B')
    localStorage.setItem('mat_resume', JSON.stringify(draft({ user: 'ucenik-a' })))
    render(<core.App />)
    expect(screen.queryByText('Nastavi ispit')).toBeNull()
  })

  it('istekli nacrt bez oznake čeka odluku učenika i ne dobiva oznaku', async () => {
    plan(false)
    grades = [reply(GRADE)]
    await resumeWith({})
    await screen.findByText('Predati spremljene odgovore?')
    expect(posts).toHaveLength(0)
    expect(resume().user).toBeUndefined()
    fireEvent.click(screen.getByText('Predaj ispit'))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].answers).toEqual({ 1: 'A' })
  })

  it('istekli nacrt bez oznake može se odbaciti', async () => {
    vi.stubGlobal('confirm', () => true)
    const onExit = await resumeWith({})
    fireEvent.click(await screen.findByText('Odbaci odgovore'))
    expect(resume()).toBeNull()
    expect(onExit).toHaveBeenCalled()
    expect(posts).toHaveLength(0)
  })

  it('ne šalje predaju kad je u međuvremenu prijavljen drugi račun', async () => {
    core.__setUser('ucenik-a', async () => 'ucenik-b')
    await resumeWith({ user: 'ucenik-a' })
    await screen.findByText(/prijavljen drugi račun/)
    expect(posts).toHaveLength(0)
    expect(resume()).toMatchObject({ user: 'ucenik-a', answers: { 1: 'A' } })
  })
})

describe('trajno odbijena predaja', () => {
  it.each([[400, true], [404, true], [401, false], [500, false]])('status %i: odbacivanje ponuđeno %s', async (status, offered) => {
    vi.stubGlobal('confirm', () => true)
    grades = [reply({ error: 'Neispravni odgovori.' }, status)]
    const { container } = await openExam()
    answerAndSubmit(container)
    await screen.findByText('Ispit još nije predan')
    const button = screen.queryByText('Odbaci odgovore')
    expect(!!button).toBe(offered)
    if (offered) {
      fireEvent.click(button)
      expect(resume()).toBeNull()
    } else expect(resume()).toMatchObject({ answers: { 1: 'A', 2: 'A' } })
  })
})

describe('vježba prije prve predaje', () => {
  it('nema provjere po zadatku, a rezultat je samo zbroj bez povijesti', async () => {
    plan(true)
    grades = [reply({ error: 'Odgovori na sve zadatke.' }, 422),
      reply({ pct: 50, grade: 2, cor: 1, total: 2, xpGain: 29, awaitingSubmission: true })]
    const { container, onDone } = await openExam({ practice: true })
    expect(screen.getByText(AWAITING_NOTE)).toBeTruthy()
    fireEvent.click(container.querySelectorAll('.opt')[0])
    expect(screen.queryByText(/Provjeri odgovor/)).toBeNull()
    expect(screen.queryByText(/Pogledaj/)).toBeNull()
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(posts).toHaveLength(0)
    fireEvent.click(screen.getByText(/← Prethodni/))
    answerAndSubmit(container)
    await screen.findByText('Odgovori na sve zadatke.')
    fireEvent.click(screen.getByText('Natrag na zadatke'))
    fireEvent.click(screen.getByText(/Završi ispit/))
    fireEvent.click(screen.getByText(/Predaj ispit/))
    await screen.findByText('Vježba je završena')
    expect(container.textContent).toContain('50 % · Ocjena 2 · 1/2 točno')
    expect(container.textContent).toContain(AWAITING_NOTE)
    await new Promise((r) => setTimeout(r, 80))
    expect(onDone).not.toHaveBeenCalled()
  })

  it('besplatno: bez zbroja, samo napomena', async () => {
    plan(false)
    grades = [reply({ awaitingSubmission: true })]
    const { container } = await openExam({ practice: true })
    answerAndSubmit(container)
    await screen.findByText('Vježba je završena')
    expect(container.textContent).not.toContain('Ocjena')
  })
})

describe('besplatna vježba nakon predaje', () => {
  it('provjera jednog zadatka vraća samo točno ili netočno', async () => {
    plan(false)
    practice = { keys: 'none' }
    grades = [reply({ ...GRADE, officialAnswers: undefined, scores: { 1: false } })]
    const { container } = await openExam({ practice: true })
    fireEvent.click(container.querySelectorAll('.opt')[2])
    fireEvent.click(screen.getByText(/Provjeri odgovor/))
    await screen.findByText('✗ Netočno')
    expect(posts[0]).toMatchObject({ checkOnly: true, examMode: false, answers: { 1: 'C' } })
    expect(container.querySelectorAll('.opt.ok')).toHaveLength(0)
  })
})

describe('vježbe složene iz više ispita', () => {
  it('bez predanog ispita objasne što treba, a nakon predaje uzimaju samo taj ispit', async () => {
    plan(true)
    localStorage.setItem('mat_razina', 'B')
    render(<core.App />)
    fireEvent.click(screen.getByText('Dnevni izazov'))
    expect(screen.getByText('Prvo predaj jedan ispit')).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
    expect(core.summaryQuestions(true)).toEqual([])
    core.__setSubmittedExams([KEY])
    expect(core.summaryQuestions(true)).toHaveLength(3)
  })
})
