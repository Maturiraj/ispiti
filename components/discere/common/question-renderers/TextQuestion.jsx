'use client'
import React, { useId } from 'react'
import RichText from '../RichText'
import { plainText } from '@/lib/discere/rich-text'

export default function TextQuestion({ question, value, onChange, disabled = false }) {
  const descriptionId = useId()
  const numeric = question.answer?.numeric
  const algebra = question.answer?.algebra
  if (question.type === 'fill') {
    const values = value && typeof value === 'object' ? value : {}
    const bank = question.wordBank
    // U letter modu ponuda počinje slovom („A. kiša”), a odgovor je samo slovo.
    const bankValue = (word) => question.mode === 'letter' ? word.trim().split(/[.)\s]/)[0] : word
    return (
      <div style={{display:'grid', gap:12}}>
        {bank && <ul aria-label="Ponuđene riječi" style={{display:'flex', flexWrap:'wrap', gap:8, listStyle:'none', padding:0, margin:0}}>
          {bank.map((word) => <li key={word} style={{padding:'6px 10px', borderRadius:8, border:'1px solid var(--bdr)', background:'var(--s2)'}}><RichText text={word} /></li>)}
        </ul>}
        {(question.gaps || []).map((gap, index) => {
          const label = gap.label || `Praznina ${index + 1}`
          return (
            <label key={gap.id} style={{display:'grid', gap:6}}>
              <span style={{fontSize:15, fontWeight:600}}><RichText text={label} /></span>
              {bank ? <select
                aria-label={plainText(label)}
                value={values[gap.id] ?? ''}
                onChange={(event) => onChange({ ...values, [gap.id]: event.target.value })}
                disabled={disabled}
                style={{width:'100%', fontSize:16, padding:'11px 12px', borderRadius:9, border:'1px solid var(--bdr)', background:'var(--s2)', color:'var(--text)'}}
              >
                <option value="">Odaberi…</option>
                {bank.map((word) => <option key={word} value={bankValue(word)}>{plainText(word)}</option>)}
              </select> : <input
                aria-label={plainText(label)}
                type="text"
                value={values[gap.id] ?? ''}
                onChange={(event) => onChange({ ...values, [gap.id]: event.target.value })}
                disabled={disabled}
                style={{width:'100%', boxSizing:'border-box', fontSize:16, padding:'11px 12px', borderRadius:9, border:'1px solid var(--bdr)', background:'var(--s2)', color:'var(--text)'}}
              />}
            </label>
          )
        })}
      </div>
    )
  }

  return (
    <div style={{display:'grid', gap:6}}>
      <label style={{display:'grid', gap:6}}>
      <span className="sr-only">Odgovor</span>
      <input
        type="text"
        aria-describedby={numeric || algebra ? descriptionId : undefined}
        value={typeof value === 'string' ? value : ''}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        placeholder="Upiši odgovor"
        style={{width:'100%', boxSizing:'border-box', padding:'11px 12px', borderRadius:9, border:'1px solid var(--bdr)', background:'var(--s2)', color:'var(--text)',fontSize:16}}
      />
      </label>
      {algebra && <span id={descriptionId} style={{fontSize:14,lineHeight:1.6,color:'var(--muted)'}}>
        Upiši polinom u x, primjerice (x-1)^2 ili x²-2x+1. Dopušteni su decimalni zarez, razlomljeni koeficijenti i množenje 2x. Dijeli samo konstantom; potencije su od 0 do 8. Upiši samo izraz, bez f(x)=.
      </span>}
      {numeric && <span id={descriptionId} style={{fontSize:14,lineHeight:1.6,color:'var(--muted)'}}>
        Broj ili razlomak; decimalni zarez je dopušten. {numeric.unit && <>{numeric.unit.required ? 'Obvezna jedinica' : 'Jedinica'}: {numeric.unit.label}. </>}
        {numeric.absoluteTolerance !== undefined && <>Zadana apsolutna tolerancija: {numeric.absoluteTolerance}.</>}
      </span>}
    </div>
  )
}
