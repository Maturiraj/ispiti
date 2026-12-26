'use client'
import React from 'react'
import RichText from '../RichText'
import { plainText } from '@/lib/discere/rich-text'

export default function ChoiceQuestion({ question, value, onChange, disabled = false }) {
  const isMulti = question.type === 'multi'
  const selected = isMulti ? (Array.isArray(value) ? value : []) : value

  function toggle(id) {
    if (!isMulti) {
      onChange(id)
      return
    }
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    const ordered = (question.options || []).map((option) => option.id).filter((optionId) => next.has(optionId))
    onChange(ordered)
  }

  return (
    <fieldset style={{border:0, padding:0, margin:0}} disabled={disabled}>
      <legend className="sr-only">{plainText(question.prompt)}{question.stimulus?.afterText ? ` ${plainText(question.stimulus.afterText)}` : ''}</legend>
      <div style={{display:'grid', gap:10, gridTemplateColumns:(question.options || []).every((option) => option.image) ? 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))' : 'minmax(0, 1fr)'}}>
        {(question.options || []).map((option) => {
          const checked = isMulti ? selected.includes(option.id) : selected === option.id
          return (
            <label key={option.id} style={{display:'flex', alignItems:'flex-start', gap:10, padding:'12px 14px', border:`1px solid ${checked ? 'var(--accent, var(--blue))' : 'var(--bdr)'}`, background:checked ? 'var(--accent-soft, transparent)' : 'transparent', borderRadius:10, cursor:disabled ? 'default' : 'pointer'}}>
              <input
                type={isMulti ? 'checkbox' : 'radio'}
                name={`question-${question.id}`}
                checked={checked}
                onChange={() => toggle(option.id)}
                disabled={disabled}
                style={{accentColor:'var(--accent, var(--blue))', marginTop:4}}
              />
              {/^[A-Z]$/.test(option.id) && option.text !== option.id && <strong>{option.id}.</strong>}
              <span style={{minWidth:0}}>
                {option.text && <RichText text={option.text} />}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {option.image && <img src={option.image.src} alt={option.image.alt} style={{display:'block', maxWidth:'100%', height:'auto', padding:8, boxSizing:'border-box', borderRadius:8, background:'#fff'}} />}
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
