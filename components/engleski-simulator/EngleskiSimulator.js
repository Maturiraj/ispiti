'use client'

import React, { useEffect, useState, useMemo, useRef, lazy, Suspense } from 'react'
import { useAuth } from '@/lib/hooks/useAuth'
import { isOwnDraft, isUnownedDraft } from '@/lib/discere/draft-owner'
import UnownedDraft from '@/components/discere/UnownedDraft'
import { SimulatorPreviewGate, LockedAnalysisSection, LockedResultsBlock, buildUserAccess } from '@/components/discere/paywall'
import { FREE_LIMIT, canSeeDiscereAnalysis } from '@/components/discere/paywall/paywallHelpers'
import { getExamsIndex, createExamsLoader, RAZINE } from '@/lib/engleski-simulator/examsLoader'
import { chk, grade, calcXpGain, scoreLookup, updateStreak, validateUserData, validateBookmarks } from '@/lib/engleski-simulator/scoring'
import { submitGrade, newAttemptId, gradeErrorMessage } from '@/lib/engleski-simulator/gradeClient'
import { GRADE_AUTO_RETRY_MAX_SEC } from '@/lib/exam-secrets/grade-policy'
import { MCQ, InsQ, MatQ, FbQ, SaQ, FeedbackBox, AnswerHelper, ContextPanel, AudioPlayer, ModeSelect as EngModeSelect } from './components/SimSharedUI'
import { useTimer, warnMessage } from '@/lib/engleski-simulator/useTimer'
import { getExamBlocks, totalMinutes, blockCountFromIndex } from '@/lib/engleski-simulator/examStructure'
import { LL, TLBL, TBDG, TOPIC_LABELS, GC, LEVEL_NAMES, getLevel, xpProgress, xpToNext } from '@/lib/engleski-simulator/constants'
import { deriveRazina } from '@/lib/engleski-simulator/sessionRazina'
import { ENG_USER_KEY, ENG_BOOKMARKS_DELETED_KEY, isRealExamKey, saveEngSimResult, toSimProgressPayload } from '@/lib/engleski-simulator/cloudSync'
import { buildExamResult, hasFullKeys } from '@/lib/engleski-simulator/examResult'
import {
  isResumableExamKey, buildSnapshot, writeActiveSession, readActiveSession, clearActiveSession,
  clearActiveSessionFor, answeredCount, remainingSeconds, formatRemaining,
} from '@/lib/engleski-simulator/resumeSession'
import { useEngCloudSync } from '@/lib/engleski-simulator/useEngCloudSync'

// Lagani indeks ispita (bez pitanja) — jedini podaci o ispitima u početnom bundleu.
const EXAMS_INDEX = getExamsIndex()

// Lazy load screens to reduce initial bundle and memory
const Home = lazy(() => import('./screens/HomeScreen').then(m => ({ default: m.Home })))
const Results = lazy(() => import('./screens/ResultsScreen').then(m => ({ default: m.Results })))
const ErrorsScreen = lazy(() => import('./screens/ErrorAndBookmarkScreens').then(m => ({ default: m.ErrorsScreen })))
const BookmarksScreen = lazy(() => import('./screens/ErrorAndBookmarkScreens').then(m => ({ default: m.BookmarksScreen })))
const StatsScreen = lazy(() => import('./screens/StatsAndBrowseScreens').then(m => ({ default: m.StatsScreen })))
const BrowseScreen = lazy(() => import('./screens/StatsAndBrowseScreens').then(m => ({ default: m.BrowseScreen })))
const AnalyticsPanelFull = lazy(() => import('./screens/AnalyticsPanelFull').then(m => ({ default: m.AnalyticsPanelFull })))
const DailyChallengeScreen = lazy(() => import('./screens/DailyChallengeScreen'))
const VocabScreen = lazy(() => import('./screens/VocabScreen'))
const CompareScreen = lazy(() => import('./screens/CompareScreen'))
const PDFReportScreen = lazy(() => import('./screens/PDFReportScreen'))
const GuideScreen = lazy(() => import('./screens/GuideScreen'))
const TopicFilterScreen = lazy(() => import('./screens/TopicFilterScreen'))

// Loading fallback component
function ScreenLoader() {
  return <div style={{ padding: '20px', textAlign: 'center', color: 'var(--muted)' }}>Učitavamo...</div>
}

// Ekrani koji analiziraju cijelu povijest ili sva pitanja trebaju OBJE razine —
// bez njih bi analitika, filter i PDF tiho radili samo s učitanom razinom.
const FULL_EXAMS_SCREENS = ['stats', 'browse', 'errors', 'bookmarks', 'daily', 'filter', 'vocab', 'compare', 'pdf_report', 'analytics']

// Ekrani koji pokazuju točne odgovore, obrazloženja ili analizu cijele banke —
// po politici su to Standard sadržaj, pa za free tier u njih uopće ne ulazimo:
// ni ispiti se ne dovlače ni sadržaj ne dolazi u DOM, nego se prikaže placeholder
// s CTA-om. Ispitni mod i vježbanje idu svojim putem i ostaju ovdje.
// 'stats' NIJE ovdje: vlastiti rezultati, XP i povijest su besplatni — zaključana je
// samo analitika unutar njega (AnalyticsPanelBound).
//
// Dnevni izazov, virtualni ispit, vježbanje po temi i usporedba slažu sesiju od
// pitanja iz CIJELE banke i ocjenjuju je lokalno preko `chk`. Otkako free tier
// ne dobiva ni jedan ključ, taj lokalni put bi im vraćao 0 % i prazan feedback
// na točne odgovore, a usput bi za svaki ulazak povlačio svih 70 ispita. Politika
// ih je ionako svrstala u Standard (dizajn: "FREE KORISNIK GUBI FUNKCIJE …
// preskočiti ih, NE pozvati s praznim ulazom"), pa su odsad ovdje.
/** Vježbe složene iz više ispita: otvaraju se nakon prve predaje barem jednog. */
const PRACTICE_POOL_SCREENS = ['daily', 'filter', 'virtual_exam', 'errors', 'vocab']
const PAID_SCREENS = ['browse', 'vocab', 'bookmarks', 'errors', 'analytics', 'pdf_report', 'daily', 'filter', 'compare', 'virtual_exam']

const PAID_SCREEN_COPY = {
  browse:       { label: 'Pregled svih pitanja', note: 'Pregled banke s točnim odgovorima i obrazloženjima dolazi sa Standard planom. Ispiti s timerom ostaju besplatni.' },
  vocab:        { label: 'Vocabulary vježba', note: 'Vježba s točnim odgovorima i obrazloženjima dolazi sa Standard planom.' },
  bookmarks:    { label: 'Bookmarci', note: 'Spremljena pitanja s točnim odgovorima dolaze sa Standard planom.' },
  errors:       { label: 'Greške — ponavljanje', note: 'Vježbanje grešaka s obrazloženjima dolazi sa Standard planom.' },
  analytics:    { label: 'Analitika', note: 'Analiza po temama i savjeti dolaze sa Standard planom.' },
  pdf_report:   { label: 'PDF izvještaj', note: 'Izvještaj s analizom po temama dolazi sa Standard planom.' },
  daily:        { label: 'Dnevni izazov', note: 'Dnevni izazov s povratnom informacijom po pitanju dolazi sa Standard planom. Ispiti s timerom ostaju besplatni.' },
  filter:       { label: 'Vježbaj po temi', note: 'Sesije po temama s točnim odgovorima i obrazloženjima dolaze sa Standard planom.' },
  compare:      { label: 'Usporedi ispite', note: 'Usporedba ispita nad cijelom bankom dolazi sa Standard planom.' },
  virtual_exam: { label: 'Virtualni ispit', note: 'Nasumičan ispit iz cijele banke dolazi sa Standard planom. Pravi ispiti s timerom ostaju besplatni.' },
}

// Wrapper so AnalyticsPanelFull can be passed as a prop to e()-based screens
function AnalyticsPanelWrapper(props) {
  return (
    <Suspense fallback={<ScreenLoader />}>
      <AnalyticsPanelFull {...props} />
    </Suspense>
  )
}

function fisherYates(arr) {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// ── XpFloater animation component ──
function XpFloater({ amount, x, y }) {
  return (
    <div style={{
      position: 'fixed', left: x, top: y, pointerEvents: 'none', zIndex: 9999,
      fontFamily: 'var(--fh)', fontWeight: 800, fontSize: 22, color: 'var(--gold)',
      textShadow: '0 2px 12px rgba(0,0,0,.5)',
      animation: 'xpFloatUp 1.8s ease-out forwards',
    }} aria-hidden="true">+{amount} XP</div>
  )
}

// ── Sound system ──
let _sharedAudioCtx = null
function _getAudioCtx() {
  if (!_sharedAudioCtx || _sharedAudioCtx.state === 'closed') {
    _sharedAudioCtx = new (window.AudioContext || window.webkitAudioContext)()
  }
  if (_sharedAudioCtx.state === 'suspended') _sharedAudioCtx.resume().catch(() => {})
  return _sharedAudioCtx
}
function playSound(type) {
  try {
    const ctx = _getAudioCtx()
    const gain = ctx.createGain()
    gain.connect(ctx.destination)
    if (type === 'correct') {
      const osc = ctx.createOscillator()
      osc.connect(gain)
      osc.frequency.setValueAtTime(880, ctx.currentTime)
      osc.frequency.setValueAtTime(1100, ctx.currentTime + 0.08)
      gain.gain.setValueAtTime(0.2, ctx.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4)
      osc.start(ctx.currentTime)
      osc.stop(ctx.currentTime + 0.4)
    } else if (type === 'wrong') {
      const osc = ctx.createOscillator()
      osc.type = 'sawtooth'
      osc.connect(gain)
      osc.frequency.setValueAtTime(330, ctx.currentTime)
      osc.frequency.setValueAtTime(220, ctx.currentTime + 0.15)
      gain.gain.setValueAtTime(0.15, ctx.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5)
      osc.start(ctx.currentTime)
      osc.stop(ctx.currentTime + 0.5)
    } else if (type === 'warn') {
      // Neutralni kratki dvostruki ton (660 Hz) za upozorenja timera — 'wrong'
      // zvuk je signal greške i na toastu zvuči kao kazna.
      [0, 0.18].forEach(off => {
        const osc = ctx.createOscillator()
        osc.connect(gain)
        osc.frequency.setValueAtTime(660, ctx.currentTime + off)
        gain.gain.setValueAtTime(0.12, ctx.currentTime + off)
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + off + 0.12)
        osc.start(ctx.currentTime + off)
        osc.stop(ctx.currentTime + off + 0.12)
      })
    } else if (type === 'done') {
      [523, 659, 784].forEach((freq, i) => {
        const osc = ctx.createOscillator()
        osc.connect(gain)
        osc.frequency.value = freq
        gain.gain.setValueAtTime(0.15, ctx.currentTime + i * 0.12)
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.12 + 0.5)
        osc.start(ctx.currentTime + i * 0.12)
        osc.stop(ctx.currentTime + i * 0.12 + 0.5)
      })
    }
  } catch {}
}

// ── generateVirtualExam ──
function generateVirtualExam(EXAMS) {
  const targets = { mc: 16, mat: 6, fb: 10, sa: 1 }
  const allKeys = Object.keys(unlockedExams(EXAMS))
  const usedIds = new Set()
  function pickType(type, count) {
    const pool = allKeys.flatMap(k => (EXAMS[k].qs || []).filter(q => q.type === type && !usedIds.has(q.id)).map(q => ({ ...q, _examKey: k })))
    const shuffled = [...pool].sort(() => Math.random() - 0.5)
    const picked = shuffled.slice(0, count)
    picked.forEach(q => usedIds.add(q.id))
    return picked
  }
  const qs = Object.entries(targets).flatMap(([type, n]) => pickType(type, n))
    .sort(() => Math.random() - 0.5)
    // Virtualni ispit pooluje pitanja iz VIŠE ispita → izvorni q.id-ovi se mogu
    // ponavljati (npr. dva različita 'mc1'). Dodijeli jedinstven id po poziciji
    // da answers/qTimes/rev/bookmark ne kolidiraju između pitanja.
    .map((q, i) => ({ ...q, id: 'v' + i + '_' + (q.id ?? 'q') }))
  const key = 'virtual_' + Date.now()
  return { key, year: new Date().getFullYear(), season: 'virtualni', label: 'Virtualni ispit', razina: deriveRazina(qs, EXAMS), qs }
}

/** Ispiti čija su rješenja otvorena; vježbe se slažu samo od njihovih zadataka. */
function unlockedExams(EXAMS) {
  return Object.fromEntries(Object.entries(EXAMS || {}).filter(([, exam]) => hasFullKeys(exam)))
}

function AnalyticsPanel({ userData, defaultTab, onFilter, onFilterSession }) {
  const [tab, setTab] = useState('nedavno')
  const history = userData?.history || []

  if (!history.length) return (
    <div style={{ textAlign: 'center', padding: '32px 16px', color: 'var(--muted)', fontSize: 13 }}>
      Riješi prvi ispit da bi vidio/la statistike! 💪
    </div>
  )

  const avg = Math.round(history.reduce((s, h) => s + h.pct, 0) / history.length)
  const best = Math.max(...history.map(h => h.pct))
  const last5 = history.slice(-5)
  const last5avg = last5.length ? Math.round(last5.reduce((a, b) => a + b.pct, 0) / last5.length) : 0
  const trend = history.length >= 6 ? (last5avg > avg + 3 ? '↑ Rast' : last5avg < avg - 3 ? '↓ Pad' : '→ Stabilno') : '→ Premalo podataka'
  const trendColor = trend.startsWith('↑') ? 'var(--green)' : trend.startsWith('↓') ? 'var(--red)' : 'var(--muted)'
  const recent = [...history].reverse().slice(0, 15)

  const pctColor = p => p >= 85 ? 'var(--green)' : p >= 70 ? 'var(--teal)' : p >= 55 ? 'var(--gold)' : p >= 40 ? '#f97316' : 'var(--red)'

  return (
    <div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 16, flexWrap: 'wrap' }}>
        {[{ k: 'nedavno', l: '📋 Nedavni' }, { k: 'napredak', l: '📈 Napredak' }].map(t => (
          <button key={t.k} className={'filter-chip' + (tab === t.k ? ' active' : '')} onClick={() => setTab(t.k)}>{t.l}</button>
        ))}
      </div>

      {tab === 'nedavno' && (
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10, marginBottom: 18 }}>
            <div className="stat"><div className="statn">{history.length}</div><div className="statl">Ispita</div></div>
            <div className="stat"><div className="statn" style={{ color: pctColor(avg) }}>{avg}%</div><div className="statl">Prosjek</div></div>
            <div className="stat"><div className="statn" style={{ color: 'var(--green)' }}>{best}%</div><div className="statl">Rekord</div></div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {recent.map((h, i) => {
              const col = pctColor(h.pct)
              return (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--s1)', border: '1px solid var(--bdr)', borderRadius: 'var(--r)', padding: '10px 14px' }}>
                  <div style={{ fontFamily: 'var(--fh)', fontSize: 20, color: col, minWidth: 40, fontWeight: 700 }}>{h.grade}/5</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.examLabel || h.examKey}</div>
                    <div style={{ fontSize: 11, color: 'var(--muted)' }}>{h.date} · {h.cor}/{h.total} točnih · {h.mode || 'vježbanje'}</div>
                  </div>
                  <div style={{ fontSize: 16, fontWeight: 800, color: col, flexShrink: 0 }}>{h.pct}%</div>
                </div>
              )
            })}
          </div>
          {history.length > 15 && (
            <div style={{ textAlign: 'center', fontSize: 12, color: 'var(--muted)', marginTop: 10 }}>Prikazano zadnjih 15 od {history.length} ispita.</div>
          )}
        </div>
      )}

      {tab === 'napredak' && (
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10, marginBottom: 18 }}>
            <div className="stat"><div className="statn" style={{ color: pctColor(last5avg) }}>{last5avg}%</div><div className="statl">Zadnjih 5</div></div>
            <div className="stat"><div className="statn" style={{ color: 'var(--green)' }}>{best}%</div><div className="statl">Rekord</div></div>
            <div className="stat"><div className="statn" style={{ color: trendColor, fontSize: 12 }}>{trend}</div><div className="statl">Trend</div></div>
          </div>
          <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 10 }}>Svi ispiti — kronološki (najstariji → najnoviji):</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {history.map((h, i) => {
              const col = pctColor(h.pct)
              return (
                <div key={i} title={`${h.examLabel || h.examKey}: ${h.pct}% — ${h.date}`}
                  style={{ textAlign: 'center', background: col + '18', border: '1px solid ' + col + '44', borderRadius: 8, padding: '7px 9px', minWidth: 50 }}>
                  <div style={{ fontSize: 14, fontWeight: 800, color: col }}>{h.pct}%</div>
                  <div style={{ fontSize: 10, color: 'var(--muted)' }}>{h.grade}/5</div>
                </div>
              )
            })}
          </div>
          {onFilter && (
            <button className="btn btn-g" style={{ marginTop: 16, fontSize: 13 }} onClick={onFilter}>🎯 Vježbaj po temi</button>
          )}
          {onFilterSession && (
            <button className="btn btn-g" style={{ marginTop: 8, fontSize: 13 }} onClick={onFilterSession}>⚡ Vježbaj greške</button>
          )}
        </div>
      )}
    </div>
  )
}

// Timer jedne ispitne cjeline. Roditelj ga MORA renderirati s key={blockIdx} —
// useTimer čita 'totalSeconds' samo pri mountu, pa je remount preko keya način
// resetiranja odbrojavanja bez setState-a u efektu (React Compiler pravila).
// 'deadline' je apsolutni trenutak isteka tekuće cjeline iz nacrta: preostalo
// vrijeme se iz njega računa JEDNOM, u inicijalizatoru stanja, pa Date.now() ne
// ulazi u render roditelja (pravilo čistoće), a osvježavanje stranice ne vrati
// pun timer. Bez roka (vježbanje, prvi ulazak) vrijedi 'totalSeconds'.
function BlockTimer({ totalSeconds, deadline, run, onExpire, onWarn, label }) {
  const [tot] = useState(() => (
    Number.isFinite(deadline) ? Math.max(0, Math.round((deadline - Date.now()) / 1000)) : totalSeconds
  ))
  const { d, cls } = useTimer(tot, run, onExpire, [600, 300], onWarn)
  return (
    <span
      className={`timer${cls ? ' ' + cls : ''}`}
      role="timer"
      aria-label={'Preostalo vrijeme' + (label ? ' — ' + label : '')}
    >{d}</span>
  )
}

// ── Dva zapisa nedovršenog ispita, s različitim poslom ──
// 1. NACRT (`disc_eng_exam_<key>_<mode>`, ADR-001) je sigurnosna mreža SAMOG
//    ispitnog ekrana: drži odgovore, izmjerena vremena po pitanju i rok tekuće
//    cjeline, pa ni osvježavanje stranice ni pala predaja ne pojedu pokušaj.
// 2. SNAPSHOT (`eng_active_session`, resumeSession.js) je ono što vidi Home:
//    sanitiziran zapis iz kojeg se slaže kartica „Nastavi ispit”. Jedini je koji
//    čita roditelj i jedini koji smije preživjeti izlazak s ekrana.
// Nacrt se upotrebljava samo kad ispit NIJE otvoren kroz nastavak (bez 'resume'
// propa); nastavak ide isključivo kroz snapshot, pa se dva zapisa ne natežu oko
// istog stanja. Oba nestaju na istim mjestima: predaja, „← Natrag” uz potvrdu i
// „Odbaci” na kartici.

// Nedovršeni pokušaj u localStorageu. Engleski ga dosad nije imao (hrvatski ima
// `discere_exam_<key>`, matematika `mat_resume`), pa je neuspjela predaja nakon
// 90-minutne simulacije značila gubitak svega: odgovori su živjeli isključivo u
// React stanju, a osvježavanje stranice ih je brisalo.
// Pun ključ je `disc_eng_exam_<key>_<exam|practice>` — način rada je dio ključa
// jer vježbanje i simulacija istog ispita ne smiju dijeliti odgovore.
const EXAM_DRAFT_PREFIX = 'disc_eng_exam_'
const EXAM_DRAFT_TTL_MS = 6 * 60 * 60 * 1000

function examDraftKey(examKey, examMode) {
  // Samo pravi ispiti: virtualne sesije se pri svakom ulasku slažu iznova, pa bi
  // im spremljeni odgovori pripadali drugim pitanjima.
  if (!examKey || !isRealExamKey(examKey)) return null
  return EXAM_DRAFT_PREFIX + examKey + (examMode ? '_exam' : '_practice')
}

const isFreshDraft = draft => Number.isFinite(draft?.at) && Date.now() - draft.at <= EXAM_DRAFT_TTL_MS

function readExamDraft(draftKey, userId) {
  if (!draftKey) return null
  try {
    const raw = localStorage.getItem(draftKey)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    if (!isFreshDraft(parsed)) return null
    // Tuđi nacrt se ne vraća. Stari zapis vježbe nema vlasnika, ali se ne predaje sam.
    const practice = draftKey.endsWith('_practice')
    if (!isOwnDraft(parsed, userId) && !(practice && isUnownedDraft(parsed, userId))) return null
    return {
      answers: parsed.answers && typeof parsed.answers === 'object' ? parsed.answers : {},
      qTimes: parsed.qTimes && typeof parsed.qTimes === 'object' ? parsed.qTimes : {},
      // Apsolutni trenutak isteka tekuće cjeline i njezin indeks: bez njih bi
      // osvježavanje vratilo pun timer i ponovno otvorilo već zatvoreni blok.
      deadline: Number.isFinite(parsed.deadline) ? parsed.deadline : null,
      blockIdx: Number.isInteger(parsed.blockIdx) && parsed.blockIdx > 0 ? parsed.blockIdx : 0,
      // Ista predaja nakon osvježavanja mora nositi isti otisak.
      attempt: typeof parsed.attempt?.id === 'string' ? parsed.attempt : null,
    }
  } catch { return null }
}

/**
 * Otisak predaje za ove odgovore. Isti odgovori zadržavaju otisak i nakon
 * osvježavanja ili nastavka; promijenjeni odgovori su nova predaja.
 */
function attemptFor(previous, answers) {
  const key = JSON.stringify(answers || {})
  return previous?.id && previous.answers === key ? previous : { id: newAttemptId(), answers: key }
}

function rememberAttempt(draftKey, attempt, userId) {
  if (!draftKey) return
  try {
    const saved = JSON.parse(localStorage.getItem(draftKey) || 'null')
    localStorage.setItem(draftKey, JSON.stringify({
      ...(isOwnDraft(saved, userId) ? saved : { at: Date.now(), owner: userId }), attempt,
    }))
  } catch {}
}

function clearExamDraft(draftKey) {
  if (!draftKey) return
  try { localStorage.removeItem(draftKey) } catch {}
}

/**
 * Obriši nacrt tog ispita u OBA načina rada. Koristi „Odbaci” na kartici
 * „Nastavi ispit”: bez ovoga bi snapshot nestao, a nacrt preživio i pri
 * sljedećem ulasku u isti ispit vratio upravo one odgovore koje je korisnik
 * maloprije odbacio.
 */
function clearExamDraftsFor(examKey) {
  clearExamDraft(examDraftKey(examKey, true))
  clearExamDraft(examDraftKey(examKey, false))
}

// Razmak između dva zapisa snapshota aktivne sesije (spec: ≤ 500 ms).
const SNAPSHOT_DEBOUNCE_MS = 400

// Named export radi testova blokovske navigacije (exam-play-blocks.test.js) —
// ponašanje je nepromijenjeno, default export i dalje je EngleskiSimulator.
//
// 'resume' je snapshot nedovršene sesije (lib/engleski-simulator/resumeSession.js)
// iz kojeg se podižu početni odgovori i pozicija; 'resumeSeconds' je preostalo
// vrijeme tekuće ispitne cjeline, već izračunato u roditelju (endsAt − now) da se
// Date.now() ne zove tijekom rendera.
/** Vježba prije prve predaje: ukupan rezultat bez podataka po zadatku. */
function PracticeTotals({ totals, onExit }) {
  return (
    <div style={{ maxWidth: 560, margin: '0 auto', padding: '40px 20px', textAlign: 'center' }} role="status">
      <h2 style={{ fontSize: 20, marginBottom: 10 }}>Vježba je završena</h2>
      {Number.isFinite(totals.pct) && <p style={{ fontSize: 18, fontWeight: 700 }}>{totals.pct} % · Ocjena {totals.grade} · Točno {totals.cor} od {totals.total}</p>}
      <p style={{ color: 'var(--muted)', margin: '12px 0 20px' }}>
        {Number.isFinite(totals.pct) ? 'Rješenja i rezultat po zadacima otvaraju' : 'Rezultat i rješenja vježbe otvaraju'} se nakon prve predaje ovog ispita.
      </p>
      {totals.serverSaved === false && <p>Rezultat ove vježbe nije spremljen.</p>}
      <button className="btn btn-g" onClick={onExit}>← Natrag</button>
    </div>
  )
}

/** Na koliko se zadataka ocjena odnosi, kad dio ispita traži ručnu provjeru. */
function GradedNote({ scores }) {
  const all = Object.values(scores)
  const graded = all.filter(v => typeof v === 'boolean').length
  if (graded === all.length) return null
  return <p>Ocjena se odnosi na {graded} od {all.length} zadataka. Ostale odgovore usporedi sa službenima.</p>
}

/** Nacrt simulacije bez vlasnika prvo traži odluku učenika (v. lib/discere/draft-owner.js). */
export function ExamPlayScreen(props) {
  const { exam, examMode, resume, userId = null, onExit } = props
  return (
    <UnownedDraft
      storageKey={examMode && !resume ? examDraftKey(exam?.key, true) : null}
      userId={userId}
      find={draft => isFreshDraft(draft) && isUnownedDraft(draft, userId)}
      isExpired={draft => Number.isFinite(draft.deadline) && draft.deadline <= Date.now()
        && (draft.blockIdx || 0) >= getExamBlocks(exam).length - 1}
      onExit={onExit}
    >{() => <ExamPlay {...props} userId={userId} />}</UnownedDraft>
  )
}

function ExamPlay({ userId, exam, examMode, timedMode, examContext, onExit, onDone, userAccess, isPro, examLookup, soundOn, onBookmarkChange, resume = null, resumeSeconds = null }) {
  const qs = useMemo(() => exam?.qs || [], [exam])
  // NAČIN RADA JE DIO KLJUČA: bez njega vježbanje (u kojem „Provjeri“ pokazuje
  // točan odgovor) ostavi popunjene odgovore, a simulacija istog ispita ih pri
  // montiranju pokupi kao svoje i preda kao regularan pokušaj.
  const draftKey = examDraftKey(exam?.key, examMode)
  // Nacrt se čita JEDNOM, pri montiranju — inicijalizator stanja se izvrši samo
  // tada, pa localStorage i Date.now() ne ulaze u svaki render. Kad se u ispit
  // ulazi kroz nastavak ('resume'), nacrt se ne čita: mjerodavan je snapshot
  // koji je korisnik vidio na kartici, a ne usput zatečen zapis.
  const [draft] = useState(() => (resume ? null : readExamDraft(draftKey, userId)))
  const [cur, setCur] = useState(() => (Number.isFinite(resume?.cur) ? resume.cur : 0))
  const [answers, setAnswers] = useState(() => (resume?.answers ? { ...resume.answers } : draft?.answers || {}))
  const [rev, setRev] = useState({})
  const [qTimes, setQTimes] = useState(() => draft?.qTimes || {})
  const [bookmarks, setBookmarks] = useState(() => {
    try { return validateBookmarks(JSON.parse(localStorage.getItem('disc_eng_bookmarks') || '{}')) } catch { return {} }
  })
  const [toast, setToast] = useState(null)
  // Indeks tekuće cjeline preživljava osvježavanje: navigacija je jednosmjerna
  // („Nakon prelaska ne možeš se vratiti na ovaj dio“), pa bi povratak na nulu
  // ponovno otvorio zatvoreni blok. Pri nastavku ga daje snapshot.
  const [blockIdx, setBlockIdx] = useState(() => (
    Number.isFinite(resume?.blockIdx) ? resume.blockIdx : examMode ? draft?.blockIdx || 0 : 0
  ))
  // Predaja na poslužiteljsko ocjenjivanje: 'submitting' drži gumb zauzetim,
  // 'submitError' zadržava odgovore i nudi ponovni pokušaj (nakon isteka timera
  // druge šanse nema), a 'attemptRef' čini ponovni pokušaj idempotentnim —
  // isti id ne troši budžet od 5 ocijenjenih predaja po ispitu u 24 h.
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState(null)
  // Odbrojavanje do ponovne predaje. Ruta pušta jednu ocijenjenu predaju istog
  // ispita svakih 60 s; tada NE računamo lokalno (rezultat bi postojao samo na
  // ekranu, bez retka u sim_progress), nego pričekamo i pošaljemo ISTI attemptId.
  const [retryIn, setRetryIn] = useState(0)
  // Čeka li odbrojavanje na automatsku ponovnu predaju drži REF, ne stanje:
  // prikaz o tome ne ovisi (gumb i poruka čitaju samo 'retryIn'), a okidanje se
  // događa u callbacku odbrojavanja — ne u tijelu efekta.
  const autoRetryRef = useRef(false)
  // Čita se i pri nastavku sa snapshotom, koji otisak ne nosi.
  const [savedAttempt] = useState(() => readExamDraft(draftKey, userId)?.attempt ?? null)
  const attemptRef = useRef(savedAttempt)
  const finishRef = useRef(null)

  // Simulacija ide blok po blok prema NCVVO strukturi razine (viša 70/75/35,
  // osnovna 75/30); vježbanje i vježbanje s timerom ostaju slobodna navigacija.
  // Prekidač iz ADR-a: ima li payload ijedan ključ. Bez njega nema ni "Provjeri"
  // ni AnswerHelpera ni previewScorea — gumb koji tiho ne radi ništa gori je od
  // gumba kojeg nema, a preview bi tvrdio "0 od 3 točno" i kad su sva tri točna.
  // Povratna informacija s poslužitelja u vježbi bez ključeva: qid → tekst.
  const [feedback, setFeedback] = useState({})
  // Ukupan rezultat vježbe prije prve predaje ispita.
  const [totals, setTotals] = useState(null)
  const hasKeys = useMemo(() => qs.some(x => x && x.sol), [qs])
  // `hasKeys` je dovoljan za "Provjeri"/AnswerHelper: free vježbanje dobiva ključ
  // za prvih FREE_LIMIT pitanja, a dalje od njih paywall ionako ne pušta.
  // Za LOKALNI IZRAČUN cijele ocjene to nije dovoljno — s tri ključa od 43 pitanja
  // ispao bi rezultat od 7 %. Zato lokalni put traži ključ na SVAKOM
  // auto-ocjenjivom pitanju (plaćeni tier, keys:'full').
  const fullKeys = useMemo(() => hasFullKeys(exam), [exam])

  const blocks = useMemo(() => (examMode ? getExamBlocks(exam) : []), [examMode, exam])
  // Nacrt ili snapshot mogu nositi blockIdx izvan raspona (struktura se
  // promijenila, zapis je tuđ/star) — izvedena vrijednost je uvijek u rasponu,
  // pa restauracija nikad ne ostavi ekran bez bloka.
  const bIdx = blocks.length ? Math.min(Math.max(0, blockIdx), blocks.length - 1) : 0
  const block = blocks[bIdx] || null
  const isLastBlock = !block || bIdx >= blocks.length - 1
  // Globalni indeksi pitanja koja su trenutno dostupna (u simulaciji samo tekući blok)
  const visIdx = useMemo(() => (block ? block.qIdx : qs.map((_, i) => i)), [block, qs])
  // Ako 'cur' ne pripada tekućem bloku (npr. početna nula u ispitu bez čitanja),
  // vrijedi prvo pitanje bloka — izvedena vrijednost, bez setState-a u efektu
  const curIdx = block && !block.qIdx.includes(cur) ? block.qIdx[0] : cur
  // Trajanje timera: po cjelini u simulaciji, ukupno propisano trajanje u timed vježbanju
  const fullSeconds = (block ? block.minutes : totalMinutes(exam) || 90) * 60
  // Nastavak mjerenog moda (simulacija ili „Vježbanje ⏱”): cjelina u kojoj je
  // korisnik stao kreće od preostalog vremena (endsAt − now, izračunato u
  // roditelju), sve sljedeće od punog. Vrijednost se ne mijenja kroz život
  // komponente — useTimer ionako čita trajanje samo pri mountu, a BlockTimer se
  // remounta preko keya. (useRef zadrži samo prvu vrijednost — 'bIdx' je ovdje
  // uvijek onaj iz snapshota.)
  //
  // KAPA: nikad više od punog propisanog trajanja. 'endsAt' je apsolutno
  // vrijeme, pa bi pomicanje sistemskog sata unatrag inače poklonilo proizvoljno
  // mnogo vremena; legitiman nastavak nikad nema više od punog.
  const resumedTimer = useRef(
    (examMode || timedMode) && Number.isFinite(resumeSeconds)
      ? { blockIdx: bIdx, seconds: Math.min(Math.max(0, resumeSeconds), fullSeconds) }
      : null,
  ).current
  const timerSeconds = resumedTimer && resumedTimer.blockIdx === bIdx ? resumedTimer.seconds : fullSeconds
  // Apsolutni trenutak isteka tekuće cjeline (ms). Postoji samo u simulaciji.
  // Simulacija dobiva rok ČIM POČNE, još u inicijalizatoru stanja — ne u efektu:
  // bez zapisanog roka osvježavanje stranice remounta BlockTimer s punim
  // trajanjem, pa bi se ispit s netaknutim odgovorima mogao produljivati
  // unedogled, a takav pokušaj ocjenjivačka ruta upisuje u sim_progress kao
  // regularan (iz njega se računaju napredak i percentil). Inicijalizator se
  // izvrši samo pri montiranju, pa Date.now() ne ulazi u svaki render; dalje rok
  // postavlja goToBlock, tj. handler prijelaza na sljedeću cjelinu.
  // Deklaracija stoji OVDJE, ispod 'timerSeconds', jer joj treba njegova
  // vrijednost (nastavak kreće od preostalog, ne od punog vremena).
  const [deadline, setDeadline] = useState(() => {
    if (!examMode || !draftKey) return null
    return draft?.deadline ?? Date.now() + timerSeconds * 1000
  })
  const curQid = qs[curIdx]?.id

  // ── Snapshot aktivne sesije ──
  // Rok cjeline ('endsAt') živi u refu, ne u stanju: prikaz ga ne treba (sat
  // vodi useTimer preko 'timerSeconds'), služi samo zapisu. Tako ni Date.now()
  // ne ulazi u render ni u dodatni ciklus renderiranja.
  const resumable = isResumableExamKey(exam?.key)
  const endsAtRef = useRef(null)
  const startedAtRef = useRef(Number.isFinite(resume?.startedAt) ? resume.startedAt : null)
  const abandonedRef = useRef(false)
  // Koja je cjelina zadnja zapisana — prelazak cjeline se ne smije debounceati.
  const savedBlockRef = useRef(null)

  useEffect(() => {
    if (!resumable || abandonedRef.current) return
    let endsAt = null
    if (examMode || timedMode) {
      // Svaka cjelina dobiva svoj rok pri ulasku u nju; cjelina iz koje se
      // nastavlja zadržava rok iz snapshota — inače bi nastavak vratio puno
      // vrijeme i refresh bi bio način da se sat resetira. Iznimka je nastavak
      // kojem je vrijeme bilo kapirano (pomaknut sistemski sat): tada stari rok
      // više ne vrijedi i računa se novi iz kapiranog trajanja.
      if (endsAtRef.current === null || endsAtRef.current.blockIdx !== bIdx) {
        const keep = resumedTimer && resumedTimer.blockIdx === bIdx
          && Number.isFinite(resume?.endsAt) && resumedTimer.seconds === Math.max(0, resumeSeconds)
        endsAtRef.current = { blockIdx: bIdx, endsAt: keep ? resume.endsAt : Date.now() + timerSeconds * 1000 }
      }
      endsAt = endsAtRef.current.endsAt
    }
    if (startedAtRef.current === null) startedAtRef.current = Date.now()
    const save = () => {
      if (abandonedRef.current) return
      writeActiveSession(buildSnapshot({
        examKey: exam.key, examMode, timedMode, answers, owner: userId,
        cur: curIdx, blockIdx: bIdx, startedAt: startedAtRef.current, endsAt,
      }))
    }
    // Ulazak u ispit I svaki prelazak cjeline bilježe se ODMAH: novi rok ne smije
    // 400 ms visjeti neupisan, jer bi refresh u tom prozoru našao zapis sa starom
    // cjelinom i rokom koji je upravo istekao pa bi nastavak predao cijeli ispit.
    // Ostale promjene (odgovor, pomak po pitanjima) su debounceane.
    if (savedBlockRef.current !== bIdx) { savedBlockRef.current = bIdx; save(); return }
    const id = setTimeout(save, SNAPSHOT_DEBOUNCE_MS)
    return () => clearTimeout(id)
  }, [resumable, exam?.key, examMode, timedMode, answers, curIdx, bIdx]) // eslint-disable-line react-hooks/exhaustive-deps

  // Svjestan izlazak iz ispita (predaja ili „← Natrag”) briše snapshot;
  // refresh/zatvaranje kartice ga NE dira — u tome je cijela poanta.
  function abandonSession() {
    abandonedRef.current = true
    // Briše se samo VLASTITI zapis — nikad nedovršen ispit druge kartice.
    if (resumable) clearActiveSessionFor(exam?.key)
  }

  // Vrijeme po pitanju mjerimo u efektu — Date.now() se ne smije zvati tijekom
  // rendera (React Compiler, pravilo čistoće). Cleanup se izvrši kad se pitanje
  // (ili blok) promijeni pa tada pribilježi protekle sekunde.
  useEffect(() => {
    if (!curQid) return
    const startedAt = Date.now()
    return () => {
      const elapsed = Math.max(0, Math.round((Date.now() - startedAt) / 1000))
      if (elapsed > 0) setQTimes(prev => ({ ...prev, [curQid]: (prev[curQid] || 0) + elapsed }))
    }
  }, [curQid])

  // Odgovori, rok tekuće cjeline i njezin indeks preživljavaju osvježavanje
  // stranice i pad kartice; briše ih tek uspješna predaja, potvrđeni izlazak iz
  // simulacije ili istek TTL-a.
  useEffect(() => {
    if (!draftKey) return
    if (!Object.keys(answers).length && !Object.keys(qTimes).length && !deadline) return
    try {
      localStorage.setItem(draftKey, JSON.stringify({ at: Date.now(), owner: userId, answers, qTimes, deadline, blockIdx: bIdx, attempt: attemptRef.current }))
    } catch {}
  }, [draftKey, userId, answers, qTimes, deadline, bIdx])

  // Odbrojavanje do ponovne predaje. Hookovi moraju stajati PRIJE ranog izlaza
  // niže; `finish` je deklaracija funkcije u tijelu komponente, pa je hoistan i
  // efekt ga vidi. Ref drži najnoviju verziju — zatvaranje nad starim renderom
  // slalo bi stare odgovore.
  useEffect(() => { finishRef.current = finish })

  // Sekunda odbrojavanja; na zadnjoj se, ako je odbrojavanje krenulo zbog 429,
  // odmah šalje ponovna predaja. Oboje se događa u callbacku timera — stanje se
  // mijenja zbog proteka vremena, ne kao posljedica prethodnog renderiranja.
  useEffect(() => {
    if (retryIn <= 0) return undefined
    const t = setTimeout(() => {
      if (retryIn > 1) { setRetryIn(retryIn - 1); return }
      setRetryIn(0)
      if (autoRetryRef.current) {
        autoRetryRef.current = false
        void finishRef.current?.()
      }
    }, 1000)
    return () => clearTimeout(t)
  }, [retryIn])

  if (!exam || !qs.length) {
    return (
      <div style={{ maxWidth: 760, margin: '0 auto', padding: '30px 20px' }}>
        <button className="btn btn-g" onClick={onExit}>← Natrag</button>
        <div style={{ marginTop: 14, color: 'var(--muted)' }}>Ispit nije dostupan.</div>
      </div>
    )
  }

  if (totals) return <PracticeTotals totals={totals} onExit={onExit} />

  const q = qs[curIdx]
  const bkKey = `${exam.key}_${q.id}`
  const isBookmarked = !!bookmarks[bkKey]

  function setAnswer(next) {
    setAnswers(prev => ({ ...prev, [q.id]: next }))
  }

  const pos = visIdx.indexOf(curIdx)

  // 'p' je pozicija unutar dostupnih pitanja (u simulaciji: unutar tekućeg bloka)
  function goToPos(p) {
    if (p < 0 || p >= visIdx.length) return
    setCur(visIdx[p])
  }

  function goToBlock(next) {
    const nb = blocks[next]
    if (!nb) return
    setBlockIdx(next)
    setCur(nb.qIdx[0])
    // Novi rok ide zajedno s indeksom: BlockTimer se remounta preko keya i uzme
    // upravo ovo trajanje, a nacrt ga zapiše za slučaj osvježavanja.
    setDeadline(Date.now() + nb.minutes * 60 * 1000)
  }

  function showToast(msg) {
    setToast(msg)
    if (soundOn) playSound('warn')
    setTimeout(() => setToast(t => (t === msg ? null : t)), 4000)
  }

  function onTimerWarn(seconds) {
    const msg = warnMessage(seconds)
    // Bez naziva cjeline korisnik u simulaciji ne zna na što se upozorenje odnosi
    if (msg) showToast(msg + (block ? ' za ' + block.label : ''))
  }

  // Istek timera: u simulaciji automatski prelaz na sljedeću cjelinu, na zadnjoj predaja.
  // finish() zatvara nad trenutnim renderom `answers` — sigurno jer useTimer u efektu
  // osvježava ref na callback pri svakom renderu, pa interval zove najnoviju verziju.
  function onTimerExpire() {
    if (!examMode) return
    if (!block) { finish(); return }
    showToast('Vrijeme za ' + block.label + ' je isteklo')
    if (isLastBlock) finish()
    else goToBlock(bIdx + 1)
  }

  async function checkAnswer() {
    if (!hasKeys && !examMode) {
      try {
        const result = await submitGrade({examKey:exam.key, answers:{[q.id]:answers[q.id]}, checkOnly:true, examMode:false, attemptId:crypto.randomUUID()})
        const id = q.id
      const ok = result.scores[id]
      const text = [ok == null ? 'Ručna provjera' : ok ? 'Točno' : 'Netočno',
        result.officialAnswers?.[id], result.details?.[id]?.exp].filter(v => typeof v === 'string').join(' · ')
      setFeedback(prev => ({ ...prev, [id]: text }))
      } catch (error) { showToast(gradeErrorMessage(error)) }
      return
    }
    setRev(prev => ({ ...prev, [q.id]: true }))
  }

  function toggleBookmark() {
    setBookmarks(prev => {
      const next = { ...prev }
      if (next[bkKey]) {
        delete next[bkKey]
        // Tombstone brisanja — bez njega bi se merge s cloudom ponašao kao
        // unija i bookmark bi se vratio s drugog uređaja.
        try {
          const del = JSON.parse(localStorage.getItem(ENG_BOOKMARKS_DELETED_KEY) || '{}')
          del[bkKey] = Date.now()
          localStorage.setItem(ENG_BOOKMARKS_DELETED_KEY, JSON.stringify(del))
        } catch {}
      } else {
        next[bkKey] = {
          qid: q.id,
          examKey: exam.key,
          examLabel: `${exam.year}. — ${exam.label}`,
          q: q.q.slice(0, 200),
          addedAt: Date.now(),
        }
        // Ponovno dodavanje briše stari tombstone (novi addedAt ionako pobjeđuje
        // u mergeu, ali čišćenje drži lokalno stanje malim).
        try {
          const del = JSON.parse(localStorage.getItem(ENG_BOOKMARKS_DELETED_KEY) || '{}')
          delete del[bkKey]
          localStorage.setItem(ENG_BOOKMARKS_DELETED_KEY, JSON.stringify(del))
        } catch {}
      }
      try { localStorage.setItem('disc_eng_bookmarks', JSON.stringify(next)) } catch {}
      return next
    })
    // Signal roditelju da pokrene cloud debounce (bookmarki nisu dio userData).
    if (onBookmarkChange) onBookmarkChange()
  }

  /** Rezultat slaže zajednički modul — isti zapis daje i automatska predaja
   * istekle sesije u roditelju (lib/engleski-simulator/examResult.js). */
  function buildResult(server) {
    return buildExamResult(exam, answers, qTimes, examMode, server, attemptRef.current?.id ?? null)
  }

  // Predaja je kraj sesije — snapshot i nacrt više nemaju što nastaviti. Briše
  // se tek kad je rezultat u rukama: pala predaja mora ostaviti oba zapisa, pa
  // ni osvježavanje stranice nakon nje ne pojede pokušaj.
  function endSession() {
    clearExamDraft(draftKey)
    abandonSession()
  }

  // Pravi ispit ocjenjuje poslužitelj. Virtualne sesije (greške, bookmarci,
  // filter, dnevni izazov) sastavljene su od pitanja iz više ispita i na
  // poslužitelju ne postoje, pa ostaju na lokalnom putu — a tamo su ključevi
  // ionako prisutni jer su ti ekrani Standard sadržaj.
  const gradedOnServer = isRealExamKey(exam?.key)

  async function finish() {
    if (submitting) return
    if (!gradedOnServer) { endSession(); onDone(buildResult(null)); return }

    attemptRef.current = attemptFor(attemptRef.current, answers)
    rememberAttempt(draftKey, attemptRef.current, userId)
    setSubmitting(true)
    setSubmitError(null)
    try {
      const server = await submitGrade({
        examKey: exam.key,
        answers,
        qTimes,
        examMode,
        attemptId: attemptRef.current.id,
      })
      setSubmitting(false)
      setRetryIn(0)
      autoRetryRef.current = false
      endSession()
      if (server.awaitingSubmission) { setTotals(server); return }
      onDone(buildResult(server))
    } catch (err) {
      setSubmitting(false)
      const wait = err?.status === 429 ? err.retryAfterSec || 0 : 0
      // Razmak od 60 s nije odbijen pokušaj nego "pričekaj": odbrojimo i pošaljemo
      // ISTI attemptId. Lokalni izračun bi ovdje bio gori i za plaćenog korisnika —
      // rezultat bi vidio na ekranu, a u sim_progressu (napredak, percentil) ga
      // ne bi bilo, dok ga ponovljena predaja uredno upiše.
      if (wait > 0 && wait <= GRADE_AUTO_RETRY_MAX_SEC) {
        setSubmitError(gradeErrorMessage(err))
        autoRetryRef.current = true
        setRetryIn(wait)
        return
      }
      // Ako klijent ima ključeve za SVA pitanja (plaćeni tier), rezultat se može
      // izračunati lokalno — pokušaj se ne smije izgubiti zbog mreže. Redak u
      // sim_progress tada upisuje onExamDone (result.serverSaved === false).
      if (fullKeys) {
        showToast(gradeErrorMessage(err) + ' Rezultat je izračunat lokalno.')
        endSession()
        onDone(buildResult(null))
        return
      }
      // Bez punih ključeva rezultat može dati samo poslužitelj. Odgovori ostaju i
      // u stanju i u oba zapisa (nacrt i snapshot), pa ni osvježavanje stranice
      // ne pojede pokušaj — korisnik ga nastavi s Homea i ponovno preda.
      setSubmitError(gradeErrorMessage(err))
    }
  }

  return (
    <div style={{ maxWidth: 860, margin: '0 auto', padding: '16px 20px 70px' }}>
      {toast && (
        <div role="status" aria-live="polite" style={{
          position: 'fixed', top: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 9999,
          background: 'var(--gold-d)', border: '1px solid var(--gold-b)', color: 'var(--gold)',
          borderRadius: 'var(--r)', padding: '8px 16px', fontSize: 13, fontWeight: 600,
          boxShadow: '0 4px 16px rgba(0,0,0,.2)',
        }}>⏱ {toast}</div>
      )}
      <div className="nav">
        <button className="btn btn-g" style={{ fontSize: 13, padding: '6px 12px' }} onClick={() => {
          if (examMode && !window.confirm('Izaći bez predaje? Napredak neće biti spremljen.')) return
          // Svjestan izlazak — za razliku od refresha, sesija se ne nudi za
          // nastavak. Potvrda doslovno obećava da napredak nestaje, pa nestaju
          // oba zapisa: bez brisanja nacrta odgovori bi se vratili pri sljedećem
          // ulasku u isti ispit.
          endSession()
          onExit()
        }}>← Natrag</button>
        <span className="ntitle">{examMode
          ? 'Simulacija' + (block ? ` · ${block.label} (${bIdx + 1}/${blocks.length})` : '')
          : timedMode ? 'Vježbanje ⏱' : 'Vježbanje'}</span>
        {(examMode || timedMode) && (
          <BlockTimer
            key={examMode ? 'block_' + bIdx : 'all'}
            totalSeconds={timerSeconds}
            deadline={examMode ? deadline : null}
            run={true}
            onExpire={onTimerExpire}
            onWarn={onTimerWarn}
            label={block ? block.label : ''}
          />
        )}
        <span className="nsp" />
        <span className="nbadge">{(pos < 0 ? 0 : pos) + 1}/{visIdx.length}</span>
        <button
          className="btn btn-g"
          style={{ fontSize: 15, padding: '4px 9px', color: isBookmarked ? 'var(--gold)' : undefined, borderColor: isBookmarked ? 'var(--gold-b)' : undefined }}
          onClick={toggleBookmark}
          title={isBookmarked ? 'Ukloni bookmark' : 'Dodaj bookmark'}
        >🔖</button>
      </div>
      {examMode && blocks.length > 1 && (
        <div role="list" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 12 }}>
          {blocks.map((b, i) => {
            const state = i < bIdx ? 'done' : i === bIdx ? 'active' : 'todo'
            const col = state === 'done' ? 'var(--green)' : state === 'active' ? 'var(--blue)' : 'var(--muted)'
            return (
              <span key={b.id} role="listitem" aria-current={state === 'active' ? 'step' : undefined} style={{
                fontSize: 11, fontWeight: 700, padding: '3px 9px', borderRadius: 99,
                border: '1px solid', borderColor: state === 'todo' ? 'var(--bdr2)' : col,
                background: state === 'todo' ? 'var(--s2)' : col + '1a', color: col,
              }}>
                {state === 'done' ? '✓ ' : state === 'active' ? '▶ ' : ''}{b.label} · {b.minutes} min
              </span>
            )
          })}
        </div>
      )}
      {!examMode && exam.awaitingSubmission && (
        <p style={{ color: 'var(--muted)', fontSize: 13, marginTop: 12 }}>Rješenja i provjera po zadatku otvaraju se nakon prve predaje ovog ispita.</p>
      )}
      <SimulatorPreviewGate
        userAccess={userAccess}
        currentQuestionIndex={curIdx}
        totalQuestions={qs.length}
        from="eng-simulator"
        freeExam={examMode}
        freePractice={!examMode}
        previewScore={hasKeys ? (() => {
          // Samo pitanja koja doista nose ključ: bez tog filtra bi pitanje bez
          // `sol` dalo chk() === null i modal bi tvrdio "0 od 3 točno" i kad su
          // sva tri točna.
          const pqs = qs.filter(x => x.type !== 'sa' && x.type !== 'es' && x.sol).slice(0, FREE_LIMIT)
          return { correct: pqs.filter(x => chk(x, answers[x.id]) === true).length, total: pqs.length }
        })() : null}
      >
        {({ isLocked, openPaywall }) => (
          <div className="card" style={{ marginTop: 14 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
              <span className="topic-tag">{TOPIC_LABELS[q.topic] || q.topic || 'Tema'}</span>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{TLBL[q.type] || q.type}</span>
            </div>
            {isLocked ? (
              /* Zaključano: NE renderiraj stvarni sadržaj pitanja (tekst/opcije/audio/context).
                 Prije su bili u DOM-u iza samo kozmetičkog blura → čitljivi preko devtoolsa
                 (zaobilaženje paywalla). Skeleton teaser; BlurLockOverlay ide preko njega. */
              <div aria-hidden="true" style={{ padding: '4px 0 8px' }}>
                {[92, 76, 84, 58].map((w, i) => (
                  <div key={i} style={{ height: 14, width: `${w}%`, borderRadius: 6, background: 'var(--s2)', margin: '12px 0' }} />
                ))}
              </div>
            ) : (
              <>
                {/* Audio se traži po ključu IZVORNOG ispita pitanja: u virtualnom ispitu,
                    filtriranom vježbanju i sesiji grešaka exam.key je sintetički
                    ('virtual_…', 'filter_session_…') i nema ga u audio-map.json. */}
                <AudioPlayer key={(q._examKey || exam.key) + '_' + q.topic} examKey={q._examKey || exam.key} topic={q.topic} razina={exam.razina === 'mixed' ? examLookup?.[q._examKey]?.razina : exam.razina} />
                <ContextPanel examKey={exam.key} qid={q.id} examContext={examContext} />
                <div style={{ fontSize: 15, lineHeight: 1.65, marginBottom: 16, whiteSpace: 'pre-wrap' }}>{q.q}</div>

                {q.type === 'mc' && <MCQ q={q} a={answers[q.id]} setA={setAnswer} rev={!!rev[q.id]} />}
                {q.type === 'ins' && <InsQ q={q} a={answers[q.id]} setA={setAnswer} rev={!!rev[q.id]} />}
                {q.type === 'mat' && <MatQ q={q} a={answers[q.id]} setA={setAnswer} rev={!!rev[q.id]} />}
                {q.type === 'fb' && <FbQ q={q} a={answers[q.id]} setA={setAnswer} rev={!!rev[q.id]} />}
                {(q.type === 'sa' || q.type === 'es') && <SaQ q={q} a={answers[q.id]} setA={setAnswer} rev={!!rev[q.id]} />}

                {!hasKeys && feedback[q.id] && <p role="status">{feedback[q.id]}</p>}
                {!!rev[q.id] && hasKeys && <FeedbackBox q={q} a={answers[q.id]} rev={true} />}
                {!examMode && hasKeys && <AnswerHelper key={q.id} q={q} show={!!rev[q.id]} autoExpand={false} onToggle={checkAnswer} />}
              </>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap', alignItems: 'center' }}>
              {/* Bez ključa "Provjeri" ne može ništa pokazati; za zaključano
                  pitanje ostaje jer vodi na paywall, a to je njegov jedini posao. */}
              {!examMode && !rev[q.id] && (isLocked || !exam.awaitingSubmission) && <button className="btn btn-g" onClick={isLocked ? openPaywall : checkAnswer}>Provjeri</button>}
              <button className="btn btn-g" disabled={pos <= 0} onClick={() => goToPos(pos - 1)}>← Prethodno</button>
              <button className="btn btn-g" disabled={pos < 0 || pos >= visIdx.length - 1} onClick={() => goToPos(pos + 1)}>Sljedeće →</button>
              <button className="btn btn-gold" style={{ marginLeft: 'auto' }} disabled={submitting} onClick={() => {
                if (isLocked) { openPaywall(); return }
                if (examMode && !isLastBlock) {
                  if (!window.confirm('Nakon prelaska ne možeš se vratiti na ovaj dio.')) return
                  goToBlock(bIdx + 1)
                  return
                }
                if (examMode && !window.confirm('Jesi li siguran/na da želiš predati ispit?')) return
                void finish()
              }}>{submitting ? 'Predajem…' : examMode ? (isLastBlock ? 'Predaj ispit' : 'Završi dio →') : 'Vidi rezultate'}</button>
            </div>

            {submitError && (
              <div role="alert" style={{
                marginTop: 12, background: 'var(--red-d)', border: '1px solid rgba(196,48,48,.3)',
                borderRadius: 'var(--r)', padding: '12px 14px', fontSize: 13, color: 'var(--red)',
                display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap',
              }}>
                <span style={{ flex: 1, minWidth: 200 }}>
                  {submitError}
                  {retryIn > 0 && ` Ponovna predaja za ${retryIn} s…`}
                </span>
                <button
                  className="btn btn-gold"
                  disabled={submitting || retryIn > 0}
                  onClick={() => void finish()}
                >{retryIn > 0 ? `Čekam ${retryIn} s` : 'Pokušaj ponovno'}</button>
              </div>
            )}
          </div>
        )}
      </SimulatorPreviewGate>

      {/* Question navigation grid */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: '14px 2px 0' }}>
        {visIdx.map((gi, i) => {
          const item = qs[gi]
          const a = answers[item.id]
          const hasA = item.type === 'mat'
            ? (a && typeof a === 'object' && Object.values(a).some(v => v))
            : (a !== undefined && a !== null && a !== '')
          const reviewed = !!rev[item.id]
          const isCur = gi === curIdx
          const isCorrect = reviewed ? chk(item, a) === true : null
          const isWrong = reviewed ? chk(item, a) === false : null
          const btnColor = isCur
            ? 'var(--blue)'
            : reviewed
              ? (isCorrect ? 'var(--green)' : isWrong ? 'var(--red)' : 'var(--muted)')
              : (hasA ? 'var(--muted)' : null)
          return (
            <button
              key={item.id}
              onClick={() => goToPos(i)}
              style={{
                minWidth: 44, minHeight: 44, borderRadius: 6,
                fontSize: 11, fontWeight: isCur ? 800 : 600,
                cursor: 'pointer', border: '1px solid',
                borderColor: isCur ? 'var(--blue)' : (btnColor || 'var(--bdr2)'),
                background: isCur ? 'var(--blue-d)' : (btnColor ? btnColor + '1a' : 'var(--s2)'),
                color: btnColor || 'var(--muted)',
                transition: 'all .15s',
              }}
            >{i + 1}</button>
          )
        })}
      </div>
    </div>
  )
}

export default function EngleskiSimulator() {
  const { user, isPro, isPaid } = useAuth()
  return <ExamSession key={JSON.stringify([user?.id,isPaid,isPro])} user={user} isPaid={isPaid} isPro={isPro} />
}

function ExamSession({ user, isPro, isPaid }) {
  const userId = user?.id ?? null
  // Promjena računa montira novu sesiju; odgođena predaja stare tada više ne smije otići.
  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    return () => { aliveRef.current = false }
  }, [])
  const [loader] = useState(() => createExamsLoader())
  const { getLoadedSync, isExamLoaded, isRazinaLoaded, loadExamByKey, loadRazina } = loader
  const userAccess = useMemo(() => buildUserAccess({ user, isPro, isPaid }), [user, isPro, isPaid])
  const canSeeAnalysis = canSeeDiscereAnalysis(userAccess)

  const [screen, setScreen] = useState('home')
  const [screenHistory, setScreenHistory] = useState(['home'])
  const [lockedScreen, setLockedScreen] = useState(null)
  const [selectedExamKey, setSelectedExamKey] = useState(null)
  const [examMode, setExamMode] = useState(false)
  const [timedMode, setTimedMode] = useState(false)
  const [examAnswers, setExamAnswers] = useState({})
  // Mapa točno/netočno po pitanju iz odgovora ocjenjivačke rute. Dok postoji,
  // Results i sve razrade rade iz nje, a ne iz ključeva — jedini izvor istine.
  const [official, setOfficial] = useState(null)
  const [examScores, setExamScores] = useState(null)
  const [userData, setUserData] = useState(() => {
    try {
      const stored = localStorage.getItem('engleski_simulator_user')
      const parsed = stored ? JSON.parse(stored) : null
      return validateUserData(parsed)
    } catch (err) {
      console.error('Error loading user data:', err)
      return { xp: 0, streak: 0, lastDate: null, history: [], totalExams: 0, errorTracker: {}, bookmarks: [] }
    }
  })
  const [qTimes, setQTimes] = useState({})
  const [examContext, setExamContext] = useState(null)
  const [xpFloaters, setXpFloaters] = useState([])
  const [xpLiveMsg, setXpLiveMsg] = useState('')
  const [darkMode, setDarkMode] = useState(() => { try { return localStorage.getItem('eng_dark') === '1' } catch { return false } })
  const [soundOn, setSoundOn] = useState(() => { try { return localStorage.getItem('eng_sound') !== '0' } catch { return true } })
  const [filteredExam, setFilteredExam] = useState(null)
  // Nedovršena sesija: 'resumeCard' je ono što Home prikazuje (već formatirano,
  // bez Date.now() u renderu), 'resumeFor' je snapshot proslijeđen ExamPlayScreenu.
  const [resumeCard, setResumeCard] = useState(null)
  const [resumeFor, setResumeFor] = useState(null)
  // Automatska predaja istekle sesije je u tijeku (ili čeka razmak od 60 s) —
  // dvostruki klik na „Predaj i vidi rezultat” ne smije poslati dvije predaje.
  const autoSubmitRef = useRef(false)
  const [notice, setNotice] = useState(null)
  const [extraExams, setExtraExams] = useState({})
  // Učitane razine ispita (spojena mapa iz examsLoader keša) + indikator učitavanja.
  const [examsMap, setExamsMap] = useState(getLoadedSync)
  const [examsLoading, setExamsLoading] = useState(false)
  // Neuspjelo učitavanje ispita — { message, retry, signIn? } za povratnu informaciju
  const [examsError, setExamsError] = useState(null)
  const [showGuide, setShowGuide] = useState(false)

  const examLookup = useMemo(() => ({ ...examsMap, ...extraExams }), [examsMap, extraExams])
  const practiceMap = useMemo(() => unlockedExams(examsMap), [examsMap])

  // Kad je ispit ocijenio poslužitelj, Results i sve razrade gledaju njegovu
  // mapu točno/netočno; bez nje (virtualne sesije) vrijedi lokalni `chk`.
  const resultsChk = useMemo(() => (examScores ? scoreLookup(examScores) : chk), [examScores])

  // Results i Stats ekrani ne prosljeđuju examsMap analitici, pa ga injektiramo
  // ovdje — inače AnalyticsPanelFull pada na fallback s nepotpunom mapom.
  // Analitika pokazuje točne odgovore i obrazloženja pitanja iz cijele povijesti,
  // pa je za free tier zamijenjena placeholderom; vlastiti bodovi i XP iznad nje
  // ostaju besplatni.
  const AnalyticsPanelBound = useMemo(
    () => function AnalyticsPanelInjected(props) {
      if (!canSeeAnalysis) return (
        <LockedResultsBlock
          {...PAID_SCREEN_COPY.analytics}
          rows={5}
          minHeight={200}
          upgradeHref="/pro?from=eng-feature&plan=standard"
        />
      )
      return <AnalyticsPanelWrapper examsMap={examLookup} {...props} />
    },
    [examLookup, canSeeAnalysis],
  )
  const selectedExam = selectedExamKey ? examLookup[selectedExamKey] : null

  // Dark mode effect
  useEffect(() => {
    if (darkMode) document.body.classList.add('dark-mode')
    else document.body.classList.remove('dark-mode')
    try { localStorage.setItem('eng_dark', darkMode ? '1' : '0') } catch {}
  }, [darkMode])

  // Persist sound setting
  useEffect(() => {
    try { localStorage.setItem('eng_sound', soundOn ? '1' : '0') } catch {}
  }, [soundOn])

  useEffect(() => {
    fetch('/engleski-simulator/exam-context.json')
      .then(r => r.json())
      .then(data => setExamContext(data))
      .catch(() => setExamContext({}))
  }, [])

  useEffect(() => {
    // Kvota localStoragea (ili privatni mod) ne smije srušiti simulator
    try {
      if (userData) localStorage.setItem(ENG_USER_KEY, JSON.stringify(userData))
    } catch (err) { console.warn('Spremanje napretka u localStorage nije uspjelo:', err) }
  }, [userData])

  // Hidracija i debounce-spremanje u cloud žive u useEngCloudSync (isto
  // ponašanje, samo izvučeno iz komponente radi testabilnosti).
  const { bumpBookmarkRev } = useEngCloudSync({ user, userData, setUserData })

  const navigate = (newScreen) => {
    setScreen(newScreen)
    setScreenHistory(prev => [...prev, newScreen])
  }

  const goBack = () => {
    if (screenHistory.length > 1) {
      const newHistory = screenHistory.slice(0, -1)
      setScreenHistory(newHistory)
      setScreen(newHistory[newHistory.length - 1])
    } else {
      setScreen('home')
      setScreenHistory(['home'])
    }
  }

  const updateUserData = updateFn => setUserData(prev => updateFn(prev || {}))

  // Ulaz u ekran s plaćenim sadržajem: za free tier ne dovlačimo ispite i ne
  // renderiramo ekran, nego zaključani placeholder s CTA-om. `then` dobiva
  // učitanu mapu ispita (virtualni ispit je iz nje slaže).
  const goPaidScreen = (target, then) => {
    if (!canSeeAnalysis) {
      setLockedScreen(target)
      navigate('locked')
      return
    }
    ensureAllExams(map => {
      if (PRACTICE_POOL_SCREENS.includes(target) && !Object.keys(unlockedExams(map)).length) {
        navigate('practice_locked')
        return
      }
      if (then) then(map)
      else navigate(target)
    })
  }

  // Skupni dohvat cijele banke (70 zahtjeva) ima smisla samo za tier koji smije
  // vidjeti njezin sadržaj. Free tier nema nijedan ekran koji ga treba: 'stats'
  // mu dolazi iz userData, a svi ostali iz FULL_EXAMS_SCREENS su u PAID_SCREENS.
  function needsFullExams(target) {
    return FULL_EXAMS_SCREENS.includes(target) && canSeeAnalysis
  }

  function goStats() {
    if (!needsFullExams('stats')) { navigate('stats'); return }
    ensureAllExams(() => navigate('stats'))
  }

  const toggles = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginLeft: 'auto' }}>
      <button className="btn btn-g" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => setShowGuide(true)} title="Vodič za korištenje" aria-label="Vodič za korištenje">ℹ️</button>
      <button className="btn btn-g" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => goStats()} title="Statistike" aria-label="Statistike">📊</button>
      <button className="btn btn-g" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => setSoundOn(s => !s)} title={soundOn ? 'Isključi zvuk' : 'Uključi zvuk'} aria-label={soundOn ? 'Isključi zvuk' : 'Uključi zvuk'} aria-pressed={!soundOn}>{soundOn ? '🔊' : '🔇'}</button>
      <button className="btn btn-g" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => setDarkMode(d => !d)} title={darkMode ? 'Svjetli mod' : 'Tamni mod'} aria-label={darkMode ? 'Prebaci na svjetli mod' : 'Prebaci na tamni mod'} aria-pressed={darkMode}>{darkMode ? '☀️' : '🌙'}</button>
    </div>
  )

  // Istekla sesija se ne smije prikazati kao "greška mreže" — korisnik ne bi
  // znao da mu treba samo ponovna prijava.
  function describeExamsError(err) {
    if (err?.status === 401) {
      return { message: 'Sesija je istekla — prijavi se pa pokušaj ponovno.', signIn: true }
    }
    return { message: 'Učitavanje ispita nije uspjelo.', signIn: false }
  }

  function runExamLoad(load, then) {
    setExamsLoading(true)
    setExamsError(null)
    load()
      .then(() => {
        const map = getLoadedSync()
        setExamsMap(map)
        setExamsLoading(false)
        if (then) then(map)
      })
      .catch(err => {
        console.error('Učitavanje ispita nije uspjelo:', err)
        setExamsLoading(false)
        setExamsError({ ...describeExamsError(err), retry: () => runExamLoad(load, then) })
      })
  }

  // Ulazak u JEDAN ispit povlači samo taj ispit (prije: cijelu razinu, 440-791 KB
  // s ključevima). 'mode' određuje smije li payload nositi ključeve, pa je dio
  // identiteta keša — vidi examsLoader.js.
  function ensureExam(examKey, mode, then) {
    if (isExamLoaded(examKey, mode)) {
      then(getLoadedSync())
      return
    }
    runExamLoad(() => loadExamByKey(examKey, mode), then)
  }

  // Ekrani koji analiziraju cijelu povijest trebaju obje razine.
  function ensureAllExams(then) {
    if (RAZINE.every(r => isRazinaLoaded(r))) {
      then(getLoadedSync())
      return
    }
    runExamLoad(() => Promise.all(RAZINE.map(r => loadRazina(r))), then)
  }

  // Sigurnosna mreža: ako se na ekran koji treba obje razine dođe putem koji je
  // preskočio ensureAllExams (npr. povratak u povijest ili novi prop), razine se
  // dovlače ovdje. 'results' ih treba samo za analitiku nad cijelom poviješću —
  // a ona je Standard sadržaj, pa free korisnik nakon predaje više ne dovlači
  // ništa (prije je svaka predaja povlačila obje razine sa svim ključevima).
  useEffect(() => {
    // Uvjet je ovdje razvijen, a ne kroz needsFullExams(), da efekt ne ovisi o
    // funkciji koja se pri svakom renderu stvara iznova.
    const needsBank = (FULL_EXAMS_SCREENS.includes(screen) || screen === 'results') && canSeeAnalysis
    if (!needsBank) return
    if (RAZINE.every(r => isRazinaLoaded(r))) return
    let cancelled = false
    const load = () => Promise.all(RAZINE.map(r => loadRazina(r)))
      .then(() => { if (!cancelled) setExamsMap(getLoadedSync()) })
      .catch(err => {
        console.error('Učitavanje ispita nije uspjelo:', err)
        // Na 'results' je ovo POZADINSKI dohvat za analitiku: jedan neuspio
        // zahtjev od 70 ne smije progutati rezultat koji je korisnik upravo
        // zaradio i zamijeniti ga karticom o grešci.
        if (!cancelled && screen !== 'results') setExamsError({ ...describeExamsError(err), retry: load })
      })
    void load()
    return () => { cancelled = true }
  }, [screen, canSeeAnalysis])

  function onModeSelect(examKey) {
    // Odabir načina otvaramo najužim payloadom (ispitni mod, bez ijednog ključa);
    // vježbanje svoju inačicu dohvaća tek kad ga korisnik stvarno odabere.
    ensureExam(examKey, 'exam', () => {
      setSelectedExamKey(examKey)
      navigate('modeselect')
    })
  }

  function onStartExam(mode) {
    const isExam = mode === 'exam'
    ensureExam(selectedExamKey, isExam ? 'exam' : 'practice', () => {
      setExamMode(isExam)
      setTimedMode(mode === 'timed')
      setExamAnswers({})
      setQTimes({})
      setExamScores(null)
      // Ulazak kroz izbornik nije nastavak: snapshot se ne prosljeđuje, nego ga
      // prepisuje prvi zapis iz ExamPlayScreena. (Nacrt istog ispita i načina
      // rada se i dalje podiže — to je sigurnosna mreža iz ADR-001 koja čuva
      // rok cjeline, pa osvježavanje ne dijeli novih 70 minuta.)
      setResumeFor(null)
      setResumeCard(null)
      navigate('exam')
    })
  }

  // ── Nedovršena sesija (nastavak nakon refresha) ──
  // Kartica se osvježava pri svakom povratku na Home. Čitanje localStoragea i
  // sata je izlet u vanjski sustav (kao i dohvat exam-context.json niže), pa se
  // radi u callbacku, ne sinkrono u tijelu efekta — render ostaje čist i nema
  // kaskadnog renderiranja iz efekta.
  useEffect(() => {
    if (screen !== 'home') return
    let cancelled = false
    Promise.resolve().then(() => {
      if (cancelled) return
      const snap = readActiveSession(Date.now(), userId)
      const rec = snap ? EXAMS_INDEX.find(r => r.key === snap.examKey) : null
      // Ispit kojeg nema u indeksu ne može se nastaviti — zapis je bezvrijedan.
      if (snap && !rec) clearActiveSession()
      if (!snap || !rec) { setResumeCard(null); return }
      const left = remainingSeconds(snap)
      // Istekla cjelina koja NIJE zadnja nastavlja se sljedećom (kao i uživo),
      // pa „Nastavi” ondje doista nastavlja. Samo kad je istekla zadnja cjelina
      // klik predaje ispit — tada i gumb tako piše, da radnja ne iznenadi.
      const blocksLen = snap.mode === 'simulacija' ? blockCountFromIndex(rec) : 0
      const lastBlock = !blocksLen || (Number.isFinite(snap.blockIdx) ? snap.blockIdx : 0) >= blocksLen - 1
      setResumeCard({
        examKey: snap.examKey,
        label: `${rec.year}. — ${rec.label}`,
        modeLabel: snap.mode === 'simulacija' ? 'Simulacija' : snap.timedMode ? 'Vježbanje ⏱' : 'Vježbanje',
        answered: answeredCount(snap.answers),
        total: rec.qCount || 0,
        timeLabel: left === null ? null : left > 0 ? 'Preostalo ' + formatRemaining(left) : 'Vrijeme je isteklo',
        expired: left === 0,
        submitOnResume: left === 0 && snap.mode === 'simulacija' && lastBlock,
      })
    })
    return () => { cancelled = true }
  }, [screen, userId])

  // Poruka („vrijeme je isteklo dok te nije bilo”) sama nestane.
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(null), 8000)
    return () => clearTimeout(id)
  }, [notice])

  function onDiscardSession() {
    const snap = readActiveSession(Date.now(), userId)
    clearActiveSession()
    // „Odbaci” mora obrisati i nacrt tog ispita — inače bi snapshot nestao, a
    // nacrt pri sljedećem ulasku vratio odgovore koje je korisnik odbacio.
    if (snap?.examKey) clearExamDraftsFor(snap.examKey)
    setResumeCard(null)
    setResumeFor(null)
  }

  /**
   * Automatska predaja simulacije kojoj je rok istekao dok korisnika nije bilo.
   *
   * Ide ISTIM putem kao predaja iz ispita (ExamPlayScreen.finish): POST na
   * `/api/sim/eng/grade` preko submitGrade(), isti oblik odgovora (scores, cor,
   * total, pct, grade, xpGain), isti zapis iz buildExamResult() i isto rukovanje
   * greškom — kratki razmak od 60 s se odčeka pa ponovi s ISTIM attemptId, pun
   * ključ dopušta lokalni izračun, a inače se pokušaj ne gubi: snapshot ostaje i
   * kartica i dalje nudi „Predaj i vidi rezultat”. Klijent ovdje nema ključeve,
   * pa bez poslužitelja rezultata ni nema (ADR-001, odjeljak 5a).
   */
  async function submitExpiredSession(ex, snap, map, attemptId) {
    if (autoSubmitRef.current) return
    autoSubmitRef.current = true
    const draftKey = examDraftKey(ex.key, true)
    const attempt = attemptFor(readExamDraft(draftKey, userId)?.attempt, snap.answers)
    const id = attemptId || attempt.id
    if (!attemptId) rememberAttempt(draftKey, attempt, userId)
    try {
      const server = await submitGrade({
        examKey: ex.key,
        answers: snap.answers || {},
        qTimes: {},
        examMode: true,
        attemptId: id,
      })
      autoSubmitRef.current = false
      finishExpiredSession(ex, snap, map, server, id)
    } catch (err) {
      const wait = err?.status === 429 ? err.retryAfterSec || 0 : 0
      // Razmak od 60 s nije odbijen pokušaj nego „pričekaj” — odbrojimo i
      // pošaljemo isti attemptId, kao i ExamPlayScreen.
      if (wait > 0 && wait <= GRADE_AUTO_RETRY_MAX_SEC) {
        setNotice(gradeErrorMessage(err) + ` Ponovna predaja za ${wait} s…`)
        autoSubmitRef.current = false
        setTimeout(() => { if (aliveRef.current) void submitExpiredSession(ex, snap, map, id) }, wait * 1000)
        return
      }
      autoSubmitRef.current = false
      // Pun ključ (plaćeni tier) → pokušaj se ne gubi zbog mreže; redak u
      // sim_progress tada upisuje onExamDone (result.serverSaved === false).
      if (hasFullKeys(ex)) {
        setNotice(gradeErrorMessage(err) + ' Rezultat je izračunat lokalno.')
        finishExpiredSession(ex, snap, map, null, id)
        return
      }
      // Bez ključeva rezultat može dati samo poslužitelj: snapshot OSTAJE, pa
      // kartica na Homeu i dalje nudi predaju kad mreža proradi.
      setNotice(gradeErrorMessage(err))
    }
  }

  function finishExpiredSession(ex, snap, map, server, attemptId) {
    clearActiveSession()
    clearExamDraftsFor(ex.key)
    setResumeCard(null)
    setResumeFor(null)
    setExamScores(server?.scores || null)
    setNotice('Vrijeme je isteklo dok te nije bilo — ispit je predan s odgovorima koji su bili spremljeni.')
    onExamDone(buildExamResult(ex, snap.answers || {}, {}, true, server, attemptId), { exams: map })
  }

  function onResumeSession() {
    const snap = readActiveSession(Date.now(), userId)
    if (!snap) { setResumeCard(null); return }
    // Stari zapis nema oznaku računa, a prva predaja je službena.
    if (isUnownedDraft(snap, userId)
      && !window.confirm('Spremljeni odgovori nemaju oznaku računa. Nastavi samo ako su tvoji.')) return
    const isSim = snap.mode === 'simulacija'
    // Ispit se dovlači istim putem kao iz izbornika: samo taj ispit i u načinu
    // rada koji određuje smije li payload nositi ključeve (ADR-001).
    ensureExam(snap.examKey, isSim ? 'exam' : 'practice', map => {
      const ex = map[snap.examKey]
      if (!ex) { onDiscardSession(); return }
      const left = remainingSeconds(snap)
      setSelectedExamKey(snap.examKey)
      setExamMode(isSim)
      setTimedMode(!!snap.timedMode)
      setExamAnswers(snap.answers || {})
      setQTimes({})
      setExamScores(null)
      if (isSim && left === 0) {
        // 'endsAt' je rok TEKUĆE cjeline, ne cijelog ispita — pa se istek dok
        // korisnika nije bilo rješava isto kao istek uživo (onTimerExpire):
        // nije li to bila zadnja cjelina, prelazi se na sljedeću s punim
        // vremenom; tek istek ZADNJE cjeline predaje ispit. Bez toga bi
        // „nastavak unutar 24 h” za simulaciju vrijedio samo unutar trajanja
        // jedne cjeline, a dvije trećine ispita bile bi ocijenjene kao
        // neodgovorene.
        const blocks = getExamBlocks(ex)
        const bIdx = blocks.length ? Math.min(Math.max(0, snap.blockIdx || 0), blocks.length - 1) : 0
        const nextBlock = blocks[bIdx + 1]
        if (nextBlock) {
          setNotice(`Vrijeme za cjelinu ${blocks[bIdx].label} isteklo je dok te nije bilo — nastavljaš s cjelinom ${nextBlock.label}.`)
          setResumeCard(null)
          setResumeFor({ snap: { ...snap, blockIdx: bIdx + 1, cur: nextBlock.qIdx[0] }, seconds: null })
          navigate('exam')
          return
        }
        // Zadnja cjelina: ispit se predaje spremljenim odgovorima (isti ishod
        // kao istek timera uživo) — refresh ne smije biti pauza. Ocjenjuje
        // poslužitelj, istim putem kao predaja iz ispita.
        void submitExpiredSession(ex, snap, map)
        return
      }
      // 'left' je null kad zapis nema rok (nemjereno vježbanje); mjereno
      // vježbanje nastavlja od preostalog vremena, jednako kao simulacija.
      setResumeFor({ snap, seconds: left })
      navigate('exam')
    })
  }

  function showXpFloat(xpGain) {
    const id = Date.now()
    const x = Math.random() * (window.innerWidth * 0.5) + window.innerWidth * 0.25
    const y = Math.random() * 100 + 100
    setXpFloaters(prev => [...prev, { id, amount: xpGain, x, y }])
    setXpLiveMsg('+' + xpGain + ' XP')
    setTimeout(() => setXpFloaters(prev => prev.filter(f => f.id !== id)), 1800)
  }

  // navigateTo: kamo nakon spremanja rezultata. Dnevni izazov ima vlastiti
  // prikaz rezultata pa ide na 'home' — ekran 'results' bez odabranog ispita bi
  // prikazao tuđi/nepostojeći ispit.
  // 'exams' je mapa ispita svježije od examLookupa (ensureExams je razinu tek
  // učitao, pa je stanje u ovom zatvaranju još staro) — bez nje bi nastavak
  // istekle sesije ostao bez razrade po temama i bez praćenja grešaka.
  function onExamDone(result, { navigateTo = 'results', exams = null } = {}) {
    const lookup = exams ? { ...examLookup, ...exams } : examLookup
    setExamAnswers(result.answers || {})
    setQTimes(result.qTimes || {})
    // Ocjenu je dao poslužitelj → njegova mapa točno/netočno vrijedi svugdje
    // gdje se prije zvao `chk`. Bez nje (virtualne sesije) ostaje lokalni put.
    setOfficial(result.officialAnswers ? { grade: result.grade, pct: result.pct, details: result.details, repeated: result.repeated, key: result.examKey, values: result.officialAnswers } : null)
    setExamScores(result.scores || null)
    const chkFn = result.scores ? scoreLookup(result.scores) : chk
    // Sesija je gotova — nema više što nastaviti. Briše se SAMO zapis ovog
    // ispita: kroz onExamDone prolaze i sintetičke sesije (dnevni izazov,
    // virtualni ispit, greške, filtrirano vježbanje), a one po dizajnu ne smiju
    // ni pisati ni brisati snapshot nedovršene simulacije. Isto vrijedi za
    // predaju u drugoj kartici preglednika.
    if (clearActiveSessionFor(result.examKey)) {
      setResumeCard(null)
      setResumeFor(null)
    }
    if (result.repeated) return navigate(navigateTo)
    // Build topic_breakdown
    const topic_breakdown = {}
    const ex = result.qs ? { qs: result.qs } : lookup[result.examKey]
    if (ex) {
      ex.qs.forEach(q => {
        if (q.type === 'sa' || q.type === 'es') return
        const topic = q.topic || 'ostalo'
        if (!topic_breakdown[topic]) topic_breakdown[topic] = { correct: 0, total: 0 }
        topic_breakdown[topic].total++
        if (chkFn(q, result.answers?.[q.id]) === true) topic_breakdown[topic].correct++
      })
    }
    const xpGain = Number.isFinite(result.xpGain) ? result.xpGain : calcXpGain(result.pct)
    showXpFloat(xpGain)
    if (soundOn) playSound('done')
    updateUserData(prev => {
      const base = updateStreak(prev)
      const next = {
        ...base,
        xp: (base.xp || 0) + xpGain,
        totalExams: (base.totalExams || 0) + 1,
        history: [
          ...(base.history || []),
          {
            examKey: result.examKey,
            examLabel: result.examLabel,
            date: new Date().toLocaleDateString('hr'),
            // 'at' daje zapisu jednoznačan identitet pri mergeu dva uređaja
            at: Date.now(),
            pct: result.pct,
            grade: result.grade,
            cor: result.cor,
            total: result.total,
            // Rezultat po NCVVO ponderima (bez cjeline Pisanje, ponderi
            // preračunati na ocijenjene cjeline). Jedina veličina iz zapisa
            // koja je usporediva sa službenim NCVVO prosjekom — 'pct' to nije
            // jer cjeline zbraja po broju pitanja. Vidi ncvvoData.comparablePct.
            weighted: typeof result.weighted?.pct === 'number' ? result.weighted.pct : null,
            mode: result.examMode ? 'simulacija' : result.mode || 'vježbanje',
            qTimes: result.qTimes || {},
            answers: result.answers || {},
            topic_breakdown,
          },
        ],
      }

      const errTrack = { ...(next.errorTracker || {}) }
      const ex = lookup[result.examKey]
      if (ex) {
        ex.qs.forEach(q => {
          if (q.type === 'sa' || q.type === 'es') return
          const ans = result.answers?.[q.id]
          const ok = chkFn(q, ans)
          const key = `${result.examKey}_${q.id}`
          if (ok === false) {
            const prevErr = errTrack[key] || { q: q.q, topic: q.topic || 'ostalo', examKey: result.examKey, qid: q.id, count: 0 }
            errTrack[key] = { ...prevErr, count: prevErr.count + 1, lastDate: new Date().toLocaleDateString('hr') }
          } else if (ok === true && errTrack[key]) {
            errTrack[key] = { ...errTrack[key], count: Math.max(0, (errTrack[key].count || 0) - 1) }
            if (errTrack[key].count === 0) delete errTrack[key]
          }
        })
      }
      next.errorTracker = errTrack
      return next
    })

    // Redak u sim_progress u pravilu NE piše preglednik: pravi ispit upisuje
    // sama ocjenjivačka ruta (POST /api/sim/eng/grade), koja ga je i izračunala —
    // klijentov rezultat se ne uzima na vjeru (ADR-001, odjeljak 5a). Iznimka je
    // pokušaj koji je ruta odbila (mreža, 429), a klijent ga je s vlastitim
    // ključevima izračunao lokalno: bez ovoga bi ga korisnik vidio na ekranu, a
    // u napretku i percentilu ga ne bi bilo. Virtualne sesije odbija sam
    // toSimProgressPayload (isRealExamKey), pa ovdje nema dodatnog uvjeta.
    if (result.serverSaved === false) {
      // 'lookup' je svježiji od examLookupa kad je razina tek učitana (nastavak
      // istekle sesije) — inače bi razina ispala prazna.
      const payload = toSimProgressPayload(result, topic_breakdown, lookup[result.examKey]?.razina)
      if (payload) void saveEngSimResult(payload)
    }

    navigate(navigateTo)
  }

  const renderScreen = () => {
    if (examsLoading) return <ScreenLoader />
    if (examsError) return (
      <div className="eng-sim"><div className="sim-card" style={{ textAlign: 'center', padding: '32px 24px' }}>
        <div style={{ fontSize: 38, marginBottom: 12 }}>⚠️</div>
        <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>{examsError.message}</div>
        <div style={{ color: 'var(--muted)', fontSize: 13, marginBottom: 20 }}>
          {examsError.signIn ? 'Ispiti se učitavaju tek nakon prijave.' : 'Provjeri internetsku vezu pa pokušaj ponovno.'}
        </div>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
          {examsError.signIn && <a className="btn btn-gold" href="/prijava">Prijavi se</a>}
          <button className="btn btn-gold" onClick={() => { const retry = examsError.retry; setExamsError(null); if (retry) retry() }}>Pokušaj ponovno</button>
          <button className="btn btn-g" onClick={() => { setExamsError(null); goBack() }}>← Natrag</button>
        </div>
      </div></div>
    )
    // Sigurnosna mreža: na plaćeni ekran se za free tier ne ulazi ni jednim
    // putem. Ide PRIJE loadera — free tier banku ne dovlači, pa bi ga loader
    // inače držao zauvijek.
    if (screen === 'locked' || (!canSeeAnalysis && PAID_SCREENS.includes(screen))) {
      const copy = PAID_SCREEN_COPY[screen === 'locked' ? lockedScreen : screen] || PAID_SCREEN_COPY.browse
      return (
        <div className="eng-sim"><div className="sim-card" style={{ maxWidth: 640, margin: '24px auto' }}>
          <button className="btn btn-g" style={{ marginBottom: 16 }} onClick={goBack}>← Natrag</button>
          <LockedResultsBlock
            label={copy.label}
            note={copy.note}
            rows={5}
            minHeight={200}
            upgradeHref="/pro?from=eng-feature&plan=standard"
          />
        </div></div>
      )
    }
    const screenContent = (() => {
      switch (screen) {
        case 'home':
          return (
            <Home 
              onModeSelect={onModeSelect}
              userData={userData}
              toggles={toggles}
              resumeCard={resumeCard}
              onResumeSession={onResumeSession}
              onDiscardSession={onDiscardSession}
              goErrors={() => goPaidScreen('errors')}
              goBookmarks={() => goPaidScreen('bookmarks')}
              goStats={() => goStats()}
              goBrowse={() => goPaidScreen('browse')}
              goDailyChallenge={() => goPaidScreen('daily')}
              goVirtualExam={() => goPaidScreen('virtual_exam', map => { const v = generateVirtualExam(map); setExtraExams(prev => ({ ...prev, [v.key]: v })); setSelectedExamKey(v.key); navigate('virtual_exam') })}
              goFilter={() => goPaidScreen('filter')}
              goVocab={() => goPaidScreen('vocab')}
              goCompare={() => goPaidScreen('compare')}
              visaLoaded={true}
              examsIndex={EXAMS_INDEX}
              levelNames={LEVEL_NAMES}
              getLevel={getLevel}
              xpProgress={xpProgress}
              xpToNext={xpToNext}
            />
          )

        case 'modeselect':
          return (
            <EngModeSelect
              examKey={selectedExamKey}
              examsMap={examLookup}
              onBack={goBack}
              onPractice={() => onStartExam('practice')}
              onPracticeTimer={() => onStartExam('timed')}
              onExamMode={() => onStartExam('exam')}
              toggles={toggles}
            />
          )

        case 'exam':
          return (
            <ExamPlayScreen
              userId={userId}
              exam={selectedExam}
              examMode={examMode}
              timedMode={timedMode}
              examContext={examContext}
              // Snapshot vrijedi samo za ispit iz kojeg je nastao — sesija
              // grešaka i filtrirano vježbanje ulaze na isti ekran s drugim ključem.
              resume={resumeFor && resumeFor.snap.examKey === selectedExamKey ? resumeFor.snap : null}
              resumeSeconds={resumeFor && resumeFor.snap.examKey === selectedExamKey ? resumeFor.seconds : null}
              onExit={() => { setResumeFor(null); goBack() }}
              onDone={onExamDone}
              userAccess={userAccess}
              isPro={isPro}
              examLookup={examLookup}
              soundOn={soundOn}
              onBookmarkChange={bumpBookmarkRev}
            />
          )

        case 'results':
          // Bez odabranog ispita (npr. povratak u povijesti) nema što prikazati —
          // fallback s povratkom, nikako navigacija tijekom rendera.
          if (!selectedExam || !Array.isArray(selectedExam.qs)) return (
            <div className="eng-sim"><div className="sim-card" style={{ textAlign: 'center', padding: '32px 24px' }}>
              <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>Rezultati nisu dostupni</div>
              <div style={{ color: 'var(--muted)', fontSize: 13, marginBottom: 20 }}>Riješi ispit pa će se rezultati prikazati ovdje.</div>
              <button className="btn btn-g" onClick={goBack}>← Natrag</button>
            </div></div>
          )
          return (
            <>
            {official?.key === selectedExam.key && official?.repeated && <p role="status">Vježba · Ocjena {official.grade} · {official.pct} %. Prvi službeni rezultat i percentil ostaju isti. Bez dodatnog XP-a.</p>}
            {official?.key === selectedExam.key && official && (
              <details style={{ padding: 16 }}>
                <summary>Službeni odgovori</summary>
                {examScores && <GradedNote scores={examScores} />}
                {selectedExam.qs.map((q,i) => official.values[q.id] &&
                  <p key={q.id}>{i+1}. {official.values[q.id]}</p>)}
              </details>
            )}
            <Results
              exam={isPaid && official?.key === selectedExam.key && official.details
                ? { ...selectedExam, qs: selectedExam.qs.map(q => ({ ...q, ...official.details[q.id] })) }
                : selectedExam}
              answers={examAnswers}
              qTimes={qTimes}
              userData={userData}
              onBack={goBack}
              onPracticeErrors={(wrongQs, srcExam) => {
                if (!wrongQs?.length) return
                if (!wrongQs.every(q => q.sol)) { navigate('practice_locked'); return }
                // _examKey zadržava ključ izvornog ispita da AudioPlayer nađe snimku
                // (ključ sesije 'exam_errors_session' nije u audio-map.json).
                const tagged = wrongQs.map(q => (q._examKey ? q : { ...q, _examKey: srcExam.key }))
                const virtual = { key: 'exam_errors_session', year: srcExam.year, season: srcExam.season, label: `${srcExam.label} — Greške`, razina: srcExam.razina, qs: fisherYates(tagged) }
                setSelectedExamKey(virtual.key)
                setExtraExams(prev => ({ ...prev, [virtual.key]: virtual }))
                setExamMode(false)
                navigate('exam')
              }}
              onGoFilter={() => goPaidScreen('filter')}
              onGoStats={() => goStats()}
              chk={resultsChk}
              grade={grade}
              GC={GC}
              TLBL={TLBL}
              TOPIC_LABELS={TOPIC_LABELS}
              LL={LL}
              AnswerHelper={AnswerHelper}
              AnalyticsPanel={AnalyticsPanelBound}
              LEVEL_NAMES={LEVEL_NAMES}
              getLevel={getLevel}
              canSeeAnalysis={canSeeAnalysis}
            />
            <LockedAnalysisSection
              userAccess={userAccess}
              from="eng-results"
            />
            </>
          )
        
        case 'stats':
          return (
            <StatsScreen 
              userData={userData}
              onBack={goBack}
              onFilter={() => goPaidScreen('filter')}
              onFilterSession={() => goPaidScreen('errors')}
              onPDFReport={() => goPaidScreen('pdf_report')}
              LEVEL_NAMES={LEVEL_NAMES}
              getLevel={getLevel}
              xpProgress={xpProgress}
              xpToNext={xpToNext}
              AnalyticsPanel={AnalyticsPanelBound}
            />
          )
        
        case 'browse':
          return (
            <BrowseScreen 
              onBack={goBack}
              EXAMS={examsMap}
              TLBL={TLBL}
              TBDG={TBDG}
              TOPIC_LABELS={TOPIC_LABELS}
            />
          )
        
        case 'errors':
          return (
            <ErrorsScreen 
              userData={userData}
              onStart={ve => {
                if (!ve.qs.length) { navigate('practice_locked'); return }
                setExtraExams(prev => ({ ...prev, [ve.key]: ve }))
                setSelectedExamKey(ve.key)
                setExamMode(false)
                navigate('exam')
              }}
              onBack={goBack}
              examsMap={practiceMap}
              topicLabels={TOPIC_LABELS}
              fisherYates={fisherYates}
            />
          )
        
        case 'practice_locked':
          return (
            <div className="eng-sim"><div className="sim-card" style={{ textAlign: 'center' }}>
              <h2 style={{ fontSize: 16, marginBottom: 8 }}>Prvo predaj jedan ispit</h2>
              <p style={{ color: 'var(--muted)', fontSize: 13, marginBottom: 20 }}>Ova se vježba slaže od zadataka iz ispita koje si već predao/la.</p>
              <button className="btn btn-g" onClick={goBack}>← Natrag</button>
            </div></div>
          )

        case 'bookmarks':
          return (
            <BookmarksScreen 
              onBack={goBack}
              onStartSession={session => {
                const ve = { ...session, qs: session.qs.filter(q => q.sol) }
                if (!ve.qs.length) { navigate('practice_locked'); return }
                setExtraExams(prev => ({ ...prev, [ve.key]: ve }))
                setSelectedExamKey(ve.key)
                setExamMode(false)
                navigate('exam')
              }}
              examsMap={examsMap}
              topicLabels={TOPIC_LABELS}
              fisherYates={fisherYates}
              validateBookmarks={validateBookmarks}
              onBookmarkChange={bumpBookmarkRev}
            />
          )
        
        case 'daily':
          return (
            <DailyChallengeScreen
              userData={userData}
              examsMap={practiceMap}
              userAccess={userAccess}
              onBack={goBack}
              onDone={result => onExamDone(result, { navigateTo: 'home' })}
            />
          )

        case 'virtual_exam': {
          const vExam = selectedExamKey ? examLookup[selectedExamKey] : null
          if (!vExam) return <div className="eng-sim"><div className="sim-card"><button className="btn btn-ghost" onClick={goBack}>← Natrag</button><p>Greška: nema ispita.</p></div></div>
          return (
            <ExamPlayScreen
              userId={userId}
              exam={vExam}
              examMode={false}
              timedMode={false}
              examContext={examContext}
              onExit={goBack}
              onDone={onExamDone}
              userAccess={userAccess}
              isPro={isPro}
              examLookup={examLookup}
              soundOn={soundOn}
              onBookmarkChange={bumpBookmarkRev}
            />
          )
        }

        case 'vocab':
          return <VocabScreen userData={userData} onBack={goBack} examsMap={practiceMap} />

        case 'compare':
          return <CompareScreen userData={userData} onBack={goBack} examsMap={examLookup} />

        case 'pdf_report':
          return <PDFReportScreen userData={userData} onBack={goBack} examsMap={examLookup} />

        case 'guide':
          return <GuideScreen onBack={goBack} />

        case 'filter':
          return (
            <TopicFilterScreen
              userData={userData}
              onBack={goBack}
              examsMap={practiceMap}
              onStartExam={({ qs, label, isFiltered }) => {
                const key = 'filter_session_' + Date.now()
                const fExam = { key, year: new Date().getFullYear(), season: 'filter', label, razina: deriveRazina(qs, examsMap), qs }
                setExtraExams(prev => ({ ...prev, [key]: fExam }))
                setSelectedExamKey(key)
                setExamMode(false)
                navigate('exam')
              }}
            />
          )

        case 'analytics':
          return (
            <div className="eng-sim"><div className="sim-card">
              <button className="btn btn-ghost" style={{ marginBottom: 16 }} onClick={goBack}>← Natrag</button>
              <AnalyticsPanelFull userData={userData} examsMap={examsMap} onFilter={() => navigate('filter')} />
            </div></div>
          )

        default:
          return (
            <Home 
              onModeSelect={onModeSelect}
              userData={userData}
              toggles={toggles}
              resumeCard={resumeCard}
              onResumeSession={onResumeSession}
              onDiscardSession={onDiscardSession}
              goErrors={() => goPaidScreen('errors')}
              goBookmarks={() => goPaidScreen('bookmarks')}
              goStats={() => goStats()}
              goBrowse={() => goPaidScreen('browse')}
              goDailyChallenge={() => goPaidScreen('daily')}
              goVirtualExam={() => goPaidScreen('virtual_exam', map => { const v = generateVirtualExam(map); setExtraExams(prev => ({ ...prev, [v.key]: v })); setSelectedExamKey(v.key); navigate('virtual_exam') })}
              goFilter={() => goPaidScreen('filter')}
              goVocab={() => goPaidScreen('vocab')}
              goCompare={() => goPaidScreen('compare')}
              visaLoaded={true}
              examsIndex={EXAMS_INDEX}
              levelNames={LEVEL_NAMES}
              getLevel={getLevel}
              xpProgress={xpProgress}
              xpToNext={xpToNext}
            />
          )
      }
    })()

    return (
      <Suspense fallback={<ScreenLoader />}>
        {screenContent}
      </Suspense>
    )
  }

  return (
    <div className="eng-sim">
      {notice && (
        <div className="sim-notice" role="status" aria-live="polite">
          <span>{notice}</span>
          <button className="sim-notice-x" onClick={() => setNotice(null)} aria-label="Zatvori obavijest">✕</button>
        </div>
      )}
      {renderScreen()}
      {xpFloaters.map(f => <XpFloater key={f.id} amount={f.amount} x={f.x} y={f.y} />)}
      <div aria-live="polite" aria-atomic="true" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap' }}>{xpLiveMsg}</div>
      {showGuide && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 1200, background: 'rgba(0,0,0,.6)', overflowY: 'auto', padding: '20px 12px 40px' }}
          onClick={e => { if (e.target === e.currentTarget) setShowGuide(false) }}
        >
          <div style={{ maxWidth: 740, margin: '0 auto', position: 'relative' }}>
            <Suspense fallback={<div style={{ padding: 40, textAlign: 'center', color: 'var(--muted)' }}>Učitavam…</div>}>
              <GuideScreen onBack={() => setShowGuide(false)} />
            </Suspense>
          </div>
        </div>
      )}
      <style>{`
        @keyframes xpFloatUp {
          0% { opacity: 1; transform: translateY(0) scale(1); }
          60% { opacity: 1; transform: translateY(-60px) scale(1.2); }
          100% { opacity: 0; transform: translateY(-120px) scale(0.8); }
        }
      `}</style>
    </div>
  )
}
