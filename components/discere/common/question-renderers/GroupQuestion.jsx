'use client'
import React from 'react'
import ListeningPlayer from '../ListeningPlayer'
import Stimulus, { Figure } from '../Stimulus'

export default function GroupQuestion({ question, value, onChange, disabled = false, renderQuestion, listeningMode, playback, onPlaybackAction, onMediaAvailability }) {
  const values = value && typeof value === 'object' ? value : {}
  const audio = (question.assets || []).find((asset) => asset.type === 'audio')

  return (
    <div style={{display:'grid', gap:18}}>
      {question.stimulus && <div><Stimulus stimulus={question.stimulus} /></div>}
      {(question.assets || []).filter((asset) => asset.type === 'image').map((asset) => <Figure key={asset.src} asset={asset} />)}
      {audio && (question.stimulus?.listening ? <ListeningPlayer src={audio.src} policy={question.stimulus.listening} mode={listeningMode} playback={playback?.[question.id]} disabled={listeningMode==='assessment'&&disabled}
        onAction={onPlaybackAction?action=>onPlaybackAction(question.id,action):undefined} onAvailability={onMediaAvailability?ready=>onMediaAvailability(question.id,ready):undefined}/> : <audio controls src={audio.src} style={{width:'100%'}} />)}
      {(question.children || []).map((child, index) => (
        <section key={child.id} style={{paddingTop:index ? 16 : 0, borderTop:index ? '1px solid var(--bdr)' : 'none'}}>
          {renderQuestion(child, values[child.id], (next) => onChange({ ...values, [child.id]: next }), disabled)}
        </section>
      ))}
    </div>
  )
}
