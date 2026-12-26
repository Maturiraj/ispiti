'use client'

import { useState } from 'react'
import { AudioPlayer, ContextPanel } from '@/components/engleski-simulator/components/SimSharedUI'
import { renderQText, renderOptText } from '@/components/simulator/mat/core/mathText'
import styles from './guest.module.css'

function answerText(value) {
  if (Array.isArray(value)) return value.join(', ')
  if (value && typeof value === 'object') return Object.entries(value)
    .filter(([,v]) => v).map(([k,v]) => k+' → '+v).join(', ')
  return String(value ?? '').trim()
}

function Input({q, value, change, math}) {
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
      {letter}. {math ? renderOptText(option) : option}
    </label>
  })
  return <textarea aria-label="Odgovor" value={value ?? ''} onChange={e=>change(e.target.value)} />
}

export default function GuestExam({subject,examKey,figures,login}) {
  const [questions,setQuestions] = useState([])
  const [index,setIndex] = useState(0)
  const [answers,setAnswers] = useState({})
  const [context,setContext] = useState({})
  const [result,setResult] = useState(null)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const q = questions[index]
  const math = subject === 'mat'
  const display = text => math && text ? renderQText(text) : text
  const graded = questions.filter(task => typeof result?.scores[task.id] === 'boolean').length
  const empty = questions.filter(task => !answerText(answers[task.id])).length
  async function send(submit) {
    if (submit && empty && !window.confirm('Broj neodgovorenih pitanja: '+empty+'. Želiš li svejedno predati ispit?')) return
    setBusy(true)
    setError('')
    try {
      const url = '/api/sim/'+subject+(submit ? '/grade' : '/exam/'+examKey+'?mode=guest')
      const response = await fetch(url, submit ? {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({examKey,answers,examMode:true,guest:true,attemptId:crypto.randomUUID()}),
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
      <a href={login}>Otvori besplatan račun →</a>
      <h3>Službeni odgovori</h3>
      {graded < questions.length && <p>Ocjena se odnosi na {graded} od {questions.length} zadataka. Ostale odgovore usporedi sa službenima.</p>}
      {questions.map((task,i)=><p key={task.id}>
        {i+1}. {result.scores[task.id] == null ? 'Ručna provjera' : result.scores[task.id] ? 'Točno' : 'Netočno'}
        <br />Tvoj odgovor · {display(answerText(answers[task.id])) || 'Bez odgovora'}
        {result.officialAnswers[task.id] && <><br />Službeni odgovor · {display(result.officialAnswers[task.id])}</>}
      </p>)}
    </> : !q ? <button disabled={busy} onClick={()=>send(false)}>Pokreni ispit</button> :
      <fieldset disabled={busy} key={q.id}>
        <legend>Pitanje {index+1} od {questions.length}</legend>
        {subject === 'eng' && <>
          <ContextPanel examKey={examKey} qid={q.id} examContext={context} />
          {q.topic?.startsWith('listening') && <AudioPlayer examKey={examKey} topic={q.topic} razina="visa" />}
        </>}
        <div>{display(q.ctxNaslov)}</div><div>{display(q.ctx || q.context)}</div>
        <h3>{display(q.q)}</h3>{figures[q.id]}
        <Input math={math} q={q} value={answers[q.id]} change={value=>setAnswers({...answers,[q.id]:value})}/>
        <nav>
          <button disabled={!index} onClick={()=>setIndex(index-1)}>Natrag</button>
          {index+1 < questions.length ?
            <button onClick={()=>setIndex(index+1)}>Dalje</button> :
            <button onClick={()=>send(true)}>Predaj ispit</button>}
        </nav>
      </fieldset>}
  </section>
}
