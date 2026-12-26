'use client'
import { useState } from 'react'

const isFilled = value => value !== undefined && value !== null && value !== ''
  && (typeof value !== 'object' || Object.values(value).some(isFilled))

function read(storageKey) {
  try { return JSON.parse(localStorage.getItem(storageKey) || 'null') } catch { return null }
}

/**
 * Nacrt simulacije bez zapisanog vlasnika ne nastavlja se sam: učenik potvrđuje da su
 * odgovori njegovi. `find(draft)` kaže traži li zapis tu odluku; prazan nacrt je ne treba.
 */
export default function UnownedDraft({ storageKey, userId, find, isExpired, onExit, children }) {
  const [draft, setDraft] = useState(() => {
    const saved = storageKey ? read(storageKey) : null
    return saved && find(saved) && Object.values(saved.answers || {}).some(isFilled) ? saved : null
  })
  if (!draft) return children()

  const count = Object.values(draft.answers).filter(isFilled).length
  const expired = isExpired(draft)
  function keep() {
    try { localStorage.setItem(storageKey, JSON.stringify({ ...draft, owner: userId })) } catch {}
    setDraft(null)
  }
  function discard() {
    if (!window.confirm('Odbaciti spremljene odgovore? Ne mogu se vratiti.')) return
    try { localStorage.removeItem(storageKey) } catch {}
    setDraft(null)
  }
  return (
    <div role="status" style={{ maxWidth: 540, margin: '64px auto', padding: '0 20px', textAlign: 'center' }}>
      <h2 style={{ fontFamily: 'var(--fh)', fontSize: 20, marginBottom: 8 }}>Jesu li ovi odgovori tvoji?</h2>
      <p style={{ color: 'var(--muted)', fontSize: 14, lineHeight: 1.6, marginBottom: 20 }}>
        Na ovom uređaju su spremljeni odgovori ovog ispita ({count}), ali bez oznake računa.
        {expired ? ' Vrijeme ispita je isteklo, pa se mogu samo predati.' : ''} Prva predaja je službena i vrijedi za tvoj račun.
      </p>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
        <button className="btn btn-g" onClick={onExit}>← Natrag</button>
        <button className="btn btn-g" onClick={discard}>Nisu moji, odbaci</button>
        <button className="btn btn-gold" onClick={keep}>{expired ? 'Moji su, predaj' : 'Moji su, nastavi'}</button>
      </div>
    </div>
  )
}
