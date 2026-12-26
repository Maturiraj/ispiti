'use client'
import React from 'react'
import RichText from '../RichText'
import { plainText } from '@/lib/discere/rich-text'

export default function MatchingQuestion({ question, value, onChange, disabled = false }) {
  const values = value && typeof value === 'object' ? value : {}
  return (
    <div style={{display:'grid', gap:12}}>
      {(question.left || []).map((item) => (
        <label key={item.id} style={{display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap:12, alignItems:'center'}}>
          <span><RichText text={item.text} /></span>
          <select
            aria-label={plainText(item.text)}
            value={values[item.id] ?? ''}
            onChange={(event) => onChange({ ...values, [item.id]: event.target.value })}
            disabled={disabled}
            style={{minWidth:0, width:'100%', fontSize:16, padding:'10px 12px', borderRadius:9, border:'1px solid var(--bdr)', background:'var(--s2)', color:'var(--text)'}}
          >
            <option value="">Odaberi…</option>
            {(question.right || []).map((right) => <option key={right.id} value={right.id}>{plainText(right.text)}</option>)}
          </select>
        </label>
      ))}
    </div>
  )
}
