'use client'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import QuestionRenderer from './QuestionRenderer'
import ExamReview from './ExamReview'
import { Figure } from './Stimulus'
import AssessmentDialog from './AssessmentDialog'
import { LockedResultsBlock } from '@/components/discere/paywall'
import { buildResult, scoreExam } from '@/lib/discere/scoring'
import { answeredCount } from '@/lib/discere/session-store'

import { responseForQuestion, mergeQuestionResponse } from '@/lib/discere/question-responses'
import { advancePlayback, canSubmitListening, emptyPlayback, listeningQuestions } from '@/lib/learning/listening-state'

function formatTime(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds || 0))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const seconds = safe % 60
  if (hours > 0) return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function countLeaves(questions) {
  return questions.reduce((count, question) => count + (question.children ? countLeaves(question.children) : 1), 0)
}

function isAnsweredQuestion(question, responses) {
  return question.children
    ? question.children.every(child => isAnsweredQuestion(child, responses))
    : answeredCount({ value: responses[question.id] }) === 1
}

export default function ExamShell({ exam, onExit, onComplete, session, canSeeReview = true }) {
  const [localIndex, setIndex] = useState(0)
  const [localResponses, setResponses] = useState({})
  const [localFlagged, setFlagged] = useState([])
  const [localNotebooks, setNotebooks] = useState({})
  const [localPlayback, setLocalPlayback] = useState({})
  const localPlaybackRef=useRef({})
  const [mediaStatus,setMediaStatus]=useState({})
  const [confirming, setConfirming] = useState(false)
  const [showFormulas, setShowFormulas] = useState(false)
  const [localResult, setResult] = useState(null)
  const [localRemaining, setRemaining] = useState(Math.max(0, exam?.meta?.durationSec || 0))
  const startedAtRef = useRef(new Date().toISOString())

  const index = session?.view?.index ?? localIndex
  const flagged = session?.view?.flagged ?? localFlagged
  const notebooks = session?.view?.notebooks ?? localNotebooks
  const block = session?.block
  const firstIndex = block?.first ?? 0
  const lastIndex = block?.last ?? (exam?.questions?.length ?? 1) - 1
  const navigate = next => session?.onNavigate ? session.onNavigate(next) : setIndex(next)
  const responses = session ? session.responses : localResponses
  const result = session ? session.result : localResult
  const remaining = session ? session.remainingSeconds : localRemaining
  const controlled = Boolean(session)

  const questions = exam?.questions || []
  const playback=session?.view?.playback??localPlayback
  const listeningReady=canSubmitListening(questions,playback)&&Object.values(mediaStatus).every(Boolean)
  const current = questions[index]
  const unansweredCount = useMemo(() => session?.serverGraded
    ? Math.max(0, countLeaves(exam.questions) - answeredCount(responses))
    : scoreExam(exam, responses).unanswered.length, [exam, responses, session?.serverGraded])

  useEffect(() => {
    if (result || controlled) return undefined
    const timer = window.setInterval(() => {
      setRemaining((value) => Math.max(0, value - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [result, controlled])

  if (!current && !result) {
    return <div role="alert">Ispit nema zadataka.</div>
  }

  function updateCurrent(nextValue) {
    if (session) {
      if (!session.disabled) session.onAnswer(current.id, nextValue)
      return
    }
    setResponses((previous) => mergeQuestionResponse(current, nextValue, previous))
  }

  function toggleFlag() {
    if (session?.onToggleFlag) { session.onToggleFlag(current.id); return }
    setFlagged((previous) => previous.includes(current.id)
      ? previous.filter((id) => id !== current.id)
      : [...previous, current.id])
  }

  function submit() {
    if (!listeningReady && !session?.submissionPending) return
    if (session) {
      if (!session.busy) session.onSubmit()
      setConfirming(false)
      return
    }
    const completedAt = new Date().toISOString()
    const nextResult = buildResult({
      exam,
      responses,
      startedAt: startedAtRef.current,
      completedAt,
      flagged,
    })
    setConfirming(false)
    setResult(nextResult)
    onComplete?.(nextResult)
  }

  if (result) {
    return (
      <main style={{minHeight:'100vh', background:'var(--bg)', color:'var(--text)', padding:'32px 18px'}}>
        <div style={{maxWidth:680, margin:'0 auto', background:'var(--s1)', border:'1px solid var(--bdr)', borderRadius:18, padding:24}}>
          <div className="sec-label">Rezultat</div>
          {result.manualPending ? (
            <>
              <h1 style={{fontFamily:'var(--fh)', fontSize:28, margin:'8px 0 4px'}}>{result.autoPossiblePoints > 0 ? 'Automatski provjereno' : 'Čeka ručnu procjenu'}</h1>
              {result.autoPossiblePoints > 0 && <><p style={{fontSize:22, fontWeight:700, margin:'4px 0'}}>{result.earnedPoints} / {result.autoPossiblePoints} bodova</p>
              <p style={{color:'var(--muted)', marginTop:4}}>Automatski dio: {result.autoPercent}%</p></>}
              <p style={{fontSize:13, color:'var(--muted)'}}>Za ručnu provjeru: {result.manualPossiblePoints} {result.manualPossiblePoints === 1 ? 'bod' : 'bodova'}. Konačni rezultat ovisi o vrednovanju tih odgovora prema pripadajućoj rubrici.</p>
              {session?.serverGraded && <p>Puni maksimum ispita je {result.maxPoints} bodova.</p>}
            </>
          ) : (
            <>
              <h1 style={{fontFamily:'var(--fh)', fontSize:34, margin:'8px 0 4px'}}>{result.percent}%</h1>
              <p style={{color:'var(--muted)', marginTop:0}}>{result.earnedPoints} / {result.maxPoints} bodova</p>
            </>
          )}
          <p style={{fontSize:13, color:'var(--muted)'}}>Neodgovoreno: {result.unansweredCount ?? result.unanswered.length}</p>
          {session?.serverGraded && <p role="status">{result.repeated ? 'Ovaj si ispit već predao/la. Službeni rezultat ostaje prvi, a ova predaja je vježba i ne sprema se.' : 'Rezultat je spremljen.'}</p>}
          <button type="button" onClick={onExit} aria-label="Izlaz" style={{marginTop:18, padding:'10px 16px', borderRadius:10, border:'1px solid var(--bdr)', background:'var(--s2)', color:'var(--text)', cursor:'pointer'}}>Izlaz</button>
        </div>
        {session?.serverGraded
          ? <ExamReview exam={exam} responses={responses} notebooks={notebooks} notebookScope="device" grading={result} />
          : canSeeReview === false
          ? <div style={{maxWidth:680, margin:'24px auto'}}><LockedResultsBlock label="Pregled odgovora" note="Ocjena, postotak i bodovi ostaju besplatni. Pregled odgovora, ključevi i objašnjenja dolaze sa Standard planom." rows={5} minHeight={200} /></div>
          : (!session || session.reviewAvailable === true ? <ExamReview exam={exam} responses={responses} notebooks={notebooks} notebookScope={session ? 'device' : 'page'} /> : <p style={{ maxWidth: 680, margin: '24px auto', lineHeight: 1.65 }}>Pregled nije dostupan za ovu verziju sadržaja. Potvrđeni rezultat ostaje sačuvan.</p>)}
      </main>
    )
  }

  const currentValue = responseForQuestion(current, responses)
  const playbackAction=async(id,action)=>{
    if(session) return session.onPlaybackAction(id,action)
    const question=listeningQuestions(questions).find(q=>q.id===id)
    const next=advancePlayback(question.stimulus.listening,localPlaybackRef.current[id]??emptyPlayback(),action)
    localPlaybackRef.current={...localPlaybackRef.current,[id]:next}
    setLocalPlayback(localPlaybackRef.current)
    return next
  }
  const isFlagged = flagged.includes(current.id)

  return (
    <main style={{minHeight:'100vh', background:'var(--bg)', color:'var(--text)', padding:'18px 18px 88px'}}>
      <div style={{maxWidth:920, margin:'0 auto'}}>
        <header style={{display:'flex', alignItems:'center', gap:12, flexWrap:'wrap', padding:'12px 0 18px'}}>
          <button type="button" onClick={onExit} aria-label="Izlaz" style={{padding:'8px 12px', borderRadius:9, border:'1px solid var(--bdr)', background:'var(--s1)', color:'var(--text)', cursor:'pointer'}}>← Izlaz</button>
          <div style={{minWidth:0, flex:1}}>
            <strong style={{display:'block'}}>{exam.meta.label}</strong>
            <label style={{display:'inline-flex', alignItems:'center', gap:6, fontSize:14, color:'var(--muted)'}}>
              <span>Zadatak</span>
              <select aria-label="Idi na zadatak" value={index} onChange={event => navigate(Number(event.target.value))} style={{minHeight:36, fontSize:16, borderRadius:8, border:'1px solid var(--bdr)', background:'var(--s2)', color:'var(--text)'}}>
                {questions.slice(firstIndex, lastIndex + 1).map((question, offset) => <option key={question.id} value={firstIndex + offset}>
                  {firstIndex + offset + 1}{isAnsweredQuestion(question, responses) ? ' ✓' : ''}{flagged.includes(question.id) ? ' ★' : ''}
                </option>)}
              </select>
              <span>od {questions.length}</span>
            </label>
            {block && <span style={{display:'block', fontSize:13, color:'var(--muted)'}}>{block.label} · dio {block.index + 1} od {block.count}</span>}
          </div>
          <div role="timer" aria-label={block ? 'Preostalo vrijeme za ovaj dio' : 'Preostalo vrijeme'} style={{fontVariantNumeric:'tabular-nums', fontWeight:700}}>{formatTime(remaining)}</div>
        </header>

        <div style={{display:'flex', justifyContent:'space-between', gap:12, alignItems:'center', marginBottom:12, color:'var(--muted)', fontSize:12}}>
          <span>Neodgovoreno: {unansweredCount}</span>
          {exam.meta.formulaPages?.length > 0 && <button type="button" onClick={() => setShowFormulas(true)} style={{marginLeft:'auto', border:'1px solid var(--bdr)', background:'transparent', color:'var(--text)', borderRadius:9, padding:'7px 10px', cursor:'pointer'}}>Knjižica formula</button>}
          <button type="button" onClick={toggleFlag} aria-label={isFlagged ? 'Ukloni oznaku pitanja' : 'Označi pitanje'} style={{border:'1px solid var(--bdr)', background:isFlagged ? 'var(--s2)' : 'transparent', color:'var(--text)', borderRadius:9, padding:'7px 10px', cursor:'pointer'}}>
            {isFlagged ? '★ Označeno' : '☆ Označi'}
          </button>
        </div>

        <section style={{background:'var(--s1)', border:'1px solid var(--bdr)', borderRadius:16, padding:'20px clamp(16px,4vw,30px)', minHeight:300}}>
          <QuestionRenderer question={current} value={currentValue} onChange={updateCurrent} disabled={Boolean(session?.disabled)} listeningMode="assessment" playback={playback} onPlaybackAction={playbackAction} onMediaAvailability={(id,ready)=>setMediaStatus(previous=>({...previous,[id]:ready}))} notebook={notebooks[current.id]} notebookScope={session ? 'device' : 'page'} onNotebookChange={value => {
            if (session) { if (!session.disabled) session.onNotebookChange?.(current.id,value) }
            else setNotebooks(previous=>({...previous,[current.id]:value}))
          }} />
        </section>

        <nav aria-label="Navigacija ispita" style={{display:'flex', gap:10, marginTop:14}}>
          <button type="button" onClick={() => navigate(Math.max(firstIndex, index - 1))} disabled={index <= firstIndex} aria-label="Prethodno" style={{padding:'11px 15px', borderRadius:10, border:'1px solid var(--bdr)', background:'var(--s1)', color:'var(--text)'}}>Prethodno</button>
          <div style={{flex:1}}/>
          {index < lastIndex ? (
            <button type="button" onClick={() => navigate(Math.min(lastIndex, index + 1))} aria-label="Sljedeće" style={{padding:'11px 15px', borderRadius:10, border:0, background:'var(--accent, var(--blue))', color:'var(--on-accent, #fff)', fontWeight:700}}>Sljedeće</button>
          ) : block && block.index < block.count - 1 ? (
            <button type="button" onClick={() => setConfirming(true)} style={{padding:'11px 15px', borderRadius:10, border:0, background:'var(--accent, var(--blue))', color:'var(--on-accent, #fff)', fontWeight:700}}>Završi ovaj dio</button>
          ) : !session?.submissionPending && (
            <button type="button" disabled={!listeningReady} onClick={() => setConfirming(true)} aria-label="Predaj ispit" style={{padding:'11px 15px', borderRadius:10, border:0, background:'var(--accent, var(--blue))', color:'var(--on-accent, #fff)', fontWeight:700,opacity:listeningReady?1:0.5,cursor:listeningReady?'pointer':'default'}}>Predaj ispit</button>
          )}
        </nav>
        {!listeningReady&&!session?.submissionPending&&<p role="status" style={{lineHeight:1.65}}>Prije predaje dovrši barem jedno slušanje svake snimke i riješi prijavljenu pogrešku zvuka. Ako zvuk nije dostupan, izađi iz provjere bez dodjele rezultata; tehnički problem nije netočan odgovor.</p>}
        {session?.serverGraded && <div style={{marginTop:16}}>
          {session.error && <p role="alert">{session.error}</p>}
          {session.savedLocally === false && <p role="status">Nacrt se ne može spremiti na ovaj uređaj. Odgovori su dostupni dok je ova stranica otvorena.</p>}
          {session.submissionPending
            ? <>
                {session.savedLocally && !session.busy && <p>Nacrt je spremljen na ovom uređaju.</p>}
                <button type="button" disabled={session.busy || session.retryIn > 0} onClick={submit}>
                  {session.busy ? 'Šaljem predaju…' : session.retryIn > 0 ? `Ponovi predaju za ${session.retryIn} s` : 'Ponovno pošalji istu predaju'}
                </button>
              </>
            : remaining === 0 && index < lastIndex && (!block || block.index === block.count - 1) && <button type="button" disabled={!listeningReady} onClick={() => setConfirming(true)}>Predaj ispit</button>}
        </div>}
      </div>

      {showFormulas && <AssessmentDialog label="Knjižica formula" onCancel={() => setShowFormulas(false)}>
        <div style={{position:'sticky', top:0, display:'flex', justifyContent:'flex-end', paddingBottom:8}}>
          <button data-dialog-cancel type="button" onClick={() => setShowFormulas(false)} style={{minHeight:44, padding:'8px 16px', borderRadius:9, border:0, background:'var(--accent, var(--blue))', color:'var(--on-accent, #fff)', fontWeight:700}}>Zatvori</button>
        </div>
        {exam.meta.formulaPages.map(page => <Figure key={page.src} asset={page} />)}
      </AssessmentDialog>}
      {confirming && block && block.index < block.count - 1 && (
        <AssessmentDialog label="Završetak dijela" onCancel={() => setConfirming(false)}>
            <h2 style={{marginTop:0}}>Želiš li završiti ovaj dio?</h2>
            <p style={{color:'var(--muted)'}}>Na zadatke iz dijela „{block.label}” poslije se ne možeš vratiti.</p>
            <div style={{display:'flex', gap:10, justifyContent:'flex-end'}}>
              <button data-dialog-cancel type="button" onClick={() => setConfirming(false)} style={{padding:'10px 14px'}}>Odustani</button>
              <button type="button" onClick={() => { setConfirming(false); session.onFinishBlock() }} style={{padding:'10px 14px', background:'var(--accent, var(--blue))', color:'var(--on-accent, #fff)', border:0, borderRadius:9}}>Završi dio</button>
            </div>
        </AssessmentDialog>
      )}
      {confirming && !(block && block.index < block.count - 1) && (
        <AssessmentDialog label="Potvrda predaje" onCancel={() => setConfirming(false)}>
            <h2 style={{marginTop:0}}>Želiš li predati ispit?</h2>
            <p style={{color:'var(--muted)'}}>Neodgovoreno: {unansweredCount}. Nakon predaje prikazat će se rezultat.</p>
            <div style={{display:'flex', gap:10, justifyContent:'flex-end'}}>
              <button data-dialog-cancel type="button" onClick={() => setConfirming(false)} style={{padding:'10px 14px'}}>Odustani</button>
              <button type="button" onClick={submit} disabled={Boolean(session?.busy)||!listeningReady} aria-label="Potvrdi predaju" style={{padding:'10px 14px', background:'var(--accent, var(--blue))', color:'var(--on-accent, #fff)', border:0, borderRadius:9}}>Potvrdi predaju</button>
            </div>
        </AssessmentDialog>
      )}
    </main>
  )
}
