import React from 'react'
import RichText from './RichText'
import styles from './Stimulus.module.css'

/** Slika, graf ili karta. Na malom zaslonu sitne se oznake čitaju iz pune veličine. */
export function Figure({ asset, className = '' }) {
  return <figure className={`${styles.figure} ${className}`}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={asset.src} alt={asset.alt || ''} loading="lazy" />
    <figcaption><a href={asset.src} target="_blank" rel="noopener noreferrer">Otvori sliku u punoj veličini</a></figcaption>
  </figure>
}

/** Polazni tekst, programski kod i izvor uz zadatak ili skupinu. */
export default function Stimulus({ stimulus }) {
  if (!stimulus) return null
  const { text, code, source, mediaUnavailable } = stimulus
  return <>
    {typeof text === 'string' && text && <div lang={stimulus.language} className={styles.text}><RichText text={text} /></div>}
    {code && <pre className={styles.code} tabIndex={0} aria-label={`Programski kod, ${code.language}`}><code>{code.text}</code></pre>}
    {source && <p className={styles.source}>Izvor: {source.citation || [source.author, source.title, source.year].filter(Boolean).join(', ')}</p>}
    {mediaUnavailable && <p className={styles.text} role="note">{mediaUnavailable.reason} Izvornik: {mediaUnavailable.officialRef}</p>}
  </>
}
