'use client'

import { useState } from 'react'
import { AudioPlayer, ContextPanel } from '@/components/engleski-simulator/components/SimSharedUI'
import styles from './guest.module.css'

function Input({q, value, change}) {
  if (q.type === 'mat') return q.items.map((item,i) =>
    <label key={i}>{item}
      <select value={value?.[item] ?? ''} onChange={event => change({...value,[item]:event.target.value})}>
        <option value="">Odaberi par</option>
        {q.rights.map((right,index) => <option key={index}>{right}</option>)}
      </select>
    </label>)
  if (q.opts?.length) return q.opts.map((option,i) => {
    const letter = String.fromCharCode(65+i)
    const multi = q.type === 'ms'
    return <label className={styles.row} key={letter}>
      <input type={multi ? 'checkbox' : 'radio'} name={String(q.id)}
        checked={multi ? !!value?.includes(letter) : value === letter}
        onChange={event => change(!multi ? letter : event.target.checked ?
          [...(value || []),letter] : value.filter(v => v !== letter))} />
      {letter}. {option}
    </label>
  })
  return <textarea aria-label="Odgovor" value={value ?? ''} onChange={e=>change(e.target.value)} />
}

export default function GuestExam({subject,examKey,figures}) {
  const [questions,setQuestions] = useState([])
  const [index,setIndex] = useState(0)
  const [answers,setAnswers] = useState({})
  const [context,setContext] = useState({})
  const [result,setResult] = useState(null)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const q = questions[index]
  async function send(submit) {
    setBusy(true)
    setError('')
    try {
      const url = '/api/sim/'+subject+(submit ? '/grade' : '/exam/'+examKey)
      const response = await fetch(url, submit ? {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({examKey,answers,examMode:true,attemptId:crypto.randomUUID()}),
      } : {cache:'no-store'})
      const body = await response.json()
      if (!response.ok) throw new Error(body.error)
      if (submit) setResult(body)
      else {
        if (subject === 'eng') {
          const data = await fetch('/engleski-simulator/exam-context.json').then(r=>r.json())
          setContext(data)
        }
        setQuestions(body.qs)
      }
    } catch (e) { setError(e.message || 'Pokušaj ponovno.') }
    finally { setBusy(false) }
  }
  return <section>
    <h2>Ljetni rok {examKey.match(/\d{4}/)?.[0]}. {['mat','eng'].includes(subject) && '· Viša razina'}</h2>
    {error && <p role="alert">{error}</p>}
    {result ? <>
      <h2>{result.pct}% · Ocjena {result.grade}</h2>
      <p>Rezultat se ne sprema. Besplatan račun omogućuje praćenje napretka na sljedećim ispitima.</p>
      <a href="/prijava?redirect=%2Fdiscere">Otvori besplatan račun →</a>
      <h3>Službeni odgovori</h3>
      {questions.map((task,i)=><p key={task.id}>
        {i+1}. {result.scores[task.id] == null ? 'Ručna provjera' : result.scores[task.id] ? 'Točno' : 'Netočno'}
        {' · '}{result.officialAnswers[task.id]}
      </p>)}
    </> : !q ? <button disabled={busy} onClick={()=>send(false)}>Pokreni ispit</button> :
      <fieldset disabled={busy} key={q.id}>
        <legend>Pitanje {index+1} od {questions.length}</legend>
        {subject === 'eng' && <>
          <ContextPanel examKey={examKey} qid={q.id} examContext={context} />
          {q.topic?.startsWith('listening') && <AudioPlayer examKey={examKey} topic={q.topic} razina="visa" />}
        </>}
        <p>{q.ctxNaslov}</p><p>{q.ctx || q.context}</p>
        <h3>{q.q}</h3>{figures[q.id]}
        <Input q={q} value={answers[q.id]} change={value=>setAnswers({...answers,[q.id]:value})}/>
        <nav>
          <button disabled={!index} onClick={()=>setIndex(index-1)}>Natrag</button>
          {index+1 < questions.length ?
            <button onClick={()=>setIndex(index+1)}>Dalje</button> :
            <button onClick={()=>send(true)}>Predaj ispit</button>}
        </nav>
      </fieldset>}
  </section>
}
