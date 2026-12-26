// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EXAMS, ESEJI, SAZECI } from '@/app/discere/hrvatski/simulator/hrvatskiSimulatorData.js'
import { ModeSelect } from '@/app/discere/hrvatski/simulator/components/ExamScreens.jsx'
import { EssayListScreen, EssayMode, SazetakListScreen, SazetakMode } from '@/app/discere/hrvatski/simulator/components/essay/EssayScreens.jsx'
import { Home, UputeModal } from '@/app/discere/hrvatski/simulator/components/HomeScreen.jsx'
import { LektireScreen } from '@/app/discere/hrvatski/simulator/components/LektireScreen.jsx'
import { DisclaimerModal, GlossaryModal, ImporterModal, PojmovnikModal, ProPaywallModal } from '@/app/discere/hrvatski/simulator/components/modals/Modals.jsx'
import { OnboardingScreen, PracticeListScreen } from '@/app/discere/hrvatski/simulator/components/OnboardingAndLists.jsx'
import PdfReport from '@/app/discere/hrvatski/simulator/components/PdfReport.jsx'
import SkriptaModal from '@/app/discere/hrvatski/simulator/components/SkriptaModal.jsx'
import { StatsScreen } from '@/app/discere/hrvatski/simulator/components/StatsScreen.jsx'
import StudyPlanModal from '@/app/discere/hrvatski/simulator/components/StudyPlanModal.jsx'
import WrappedCard from '@/app/discere/hrvatski/simulator/components/WrappedCard.jsx'

/** Svaki zaslon sa stvarnim popisima: hvata grešku koja bi srušila simulator čim se otvori. */
const noop = () => {}
const history = [{ examKey: '2024_ljeto', examLabel: '2024 Ljetni rok', pct: 72, grade: 3, cor: 45, total: 62, xpGain: 80, date: '1. 12. 2026.', examMode: true,
  topicBreakdown: { jez_gram: { correct: 4, total: 6 } } }]
const user = { onboarded: true, xp: 80, streak: 2, history, errorTracker: {}, totalExams: 1 }
const common = new Proxy({ userData: user, isPro: false, userAccess: { subscriptionTier: 'free', isLoggedIn: true } }, {})

beforeEach(() => {
  localStorage.clear()
  vi.spyOn(console, 'error').mockImplementation((...args) => { throw new Error(args.map(String).join(' ').slice(0, 400)) })
  global.fetch = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }))
  HTMLCanvasElement.prototype.getContext = () => new Proxy({ measureText: () => ({ width: 10 }), createLinearGradient: () => ({ addColorStop: noop }), createRadialGradient: () => ({ addColorStop: noop }) }, {
    get: (target, key) => target[key] ?? noop, set: () => true,
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const homeHandlers = Object.fromEntries(['onExam', 'onPractice', 'onPracticeList', 'onFilter', 'onErrors', 'onBookmarks', 'onStats', 'onBrowse', 'onEsej', 'onSazetak',
  'onLektire', 'onPojmovnik', 'onImporter', 'onDDay', 'onDaily', 'onAdaptive', 'onWrapped', 'onAIPlan', 'onClearCustom', 'onShowDisclaimer'].map(name => [name, noop]))

it.each([
  ['početna', () => <Home {...common} {...homeHandlers} />],
  ['upute', () => <UputeModal onClose={noop} />],
  ['popis eseja', () => <EssayListScreen onBack={noop} onEsej={noop} />],
  ['popis sažetaka', () => <SazetakListScreen onBack={noop} onSazetak={noop} />],
  ['vježbanje', () => <PracticeListScreen {...common} onBack={noop} onPractice={noop} onExamMode={noop} onImporter={noop} />],
  ['statistika', () => <StatsScreen {...common} onBack={noop} onResetOnboarding={noop} onPaywall={noop} onPdfReport={noop} />],
  ['izvještaj', () => <PdfReport userData={user} onBack={noop} />],
  ['lektire', () => <LektireScreen {...common} onBack={noop} updateUserData={noop} onGoToExam={noop} onOpenSkripta={noop} />],
  ['uvod', () => <OnboardingScreen onDone={noop} />],
  ['ponuda plana za esej', () => <ProPaywallModal feature="esej" onClose={noop} />],
  ['pojmovnik', () => <PojmovnikModal onClose={noop} />],
  ['rječnik', () => <GlossaryModal onClose={noop} />],
  ['uvoz', () => <ImporterModal onClose={noop} onImport={noop} />],
  ['o simulatoru', () => <DisclaimerModal onClose={noop} />],
  ['skripta', () => <SkriptaModal url="/skripte/hrvatski" fullUrl="/skripte/hrvatski" title="Djelo" chapter="H01" onClose={noop} />],
  ['plan učenja', () => <StudyPlanModal {...common} weeks={10} onClose={noop} onPaywall={noop} />],
  ['godišnja kartica', () => <WrappedCard userData={user} onClose={noop} />],
])('zaslon se iscrtava: %s', (_, view) => {
  render(view())
  expect(document.body.textContent.length).toBeGreaterThan(5)
  expect(document.body.textContent).not.toMatch(/undefined|NaN|\[object/)
})

describe('podaci roka na zaslonima', () => {
  it('odabir načina radi za svaki rok', () => {
    for (const key of Object.keys(EXAMS)) {
      render(<ModeSelect examKey={key} onExamMode={noop} onPractice={noop} onBack={noop} onEsej={noop} onSazetak={noop} />)
      expect(screen.getByText(/Ispitni mod \(\d+ min\)/)).toBeTruthy()
      expect(document.body.textContent).not.toMatch(/undefined|NCVVO kriterij/)
      cleanup()
    }
  })

  it('svaki esej i sažetak može se otvoriti i početi', () => {
    for (const key of Object.keys(ESEJI)) {
      render(<EssayMode {...common} esejKey={key} onBack={noop} onPaywall={noop} />)
      expect(document.body.textContent).toMatch(/⏱ (okvirno )?\d+ min · okvirno \d+–\d+ riječi/)
      fireEvent.click(screen.getByText(/Počni pisati esej/))
      expect(document.body.textContent).toContain('nije službena ocjena')
      expect(document.body.textContent).not.toMatch(/undefined|NCVVO kriterij/)
      cleanup()
    }
    for (const key of Object.keys(SAZECI)) {
      render(<SazetakMode {...common} sazetakKey={key} onBack={noop} onPaywall={noop} />)
      fireEvent.click(screen.getByText(/Počni pisati \(80 min\)/))
      expect(document.body.textContent).not.toMatch(/undefined/)
      cleanup()
    }
  })
})
