'use client'
import { useState } from 'react'
import QuestionRenderer from './QuestionRenderer'
import RichText from './RichText'
import { responseForQuestion } from '@/lib/discere/question-responses'
import styles from './ExamReview.module.css'

function leaves(question) {
  return question.children ? question.children.flatMap(leaves) : [question]
}

function keyText(question) {
  const answer = question.answer
  if (!answer) return 'Ključ nije dostupan.'
  if (answer.officialText) return answer.officialText
  if (answer.rubric) return answer.rubric.map(row => row.text).join('\n')
  if (answer.correct) return answer.correct.map(id => {
    const option = question.options?.find(item => item.id === id)
    return /^[A-Z]$/.test(id) ? [id, option?.text].filter(Boolean).join('. ') : option?.text || id
  }).join('\n')
  if (Array.isArray(answer.accepted)) return answer.accepted.join(' / ')
  if (answer.accepted) return (question.gaps || []).map(gap => `${gap.label || gap.id}: ${(answer.accepted[gap.id] || []).join(' / ')}`).join('\n')
  if (answer.pairs) return (question.left || []).map(item => `${item.text}: ${question.right?.find(right => right.id === answer.pairs[item.id])?.text || answer.pairs[item.id]}`).join('\n')
  if (answer.order) return answer.order.map(id => question.items?.find(item => item.id === id)?.text || id).join(' → ')
  if (answer.values) return (question.statements || []).map(item => `${item.text}: ${answer.values[item.id] ? 'Točno' : 'Netočno'}`).join('\n')
  return 'Ključ nije dostupan.'
}

function Explanation({ explanation }) {
  const text = typeof explanation === 'string' ? explanation : explanation?.text
  if (!text) return null
  return <div className={styles.explanation}>
    <h4>{String(explanation?.source).startsWith('ai') ? 'AI povratna informacija' : 'Objašnjenje iz sadržaja'}</h4>
    <p className={styles.text}><RichText text={text} /></p>
  </div>
}

// Učenik označi kriterije koje je ispunio; procjena ostaje na ekranu i ne mijenja spremljeni rezultat.
function Criteria({ rubric, met, onToggle }) {
  const earned = rubric.reduce((sum, item, index) => sum + (met.includes(index) ? item.points : 0), 0)
  return <fieldset className={styles.criteria}>
    <legend>Usporedi svoj postupak sa službenim kriterijima</legend>
    {rubric.map((item, index) => <label key={index}>
      <input type="checkbox" checked={met.includes(index)} onChange={() => onToggle(index)} />
      <span><RichText text={item.text} /></span>
      <span className={styles.points}>{item.points} b.</span>
    </label>)}
    <p aria-live="polite">Tvoja procjena: {earned} od {rubric.reduce((sum, item) => sum + item.points, 0)}</p>
  </fieldset>
}

function ReviewedQuestion({ question, number, responses, notebook, notebookScope, grading, selfCheck, onSelfCheck }) {
  const [open, setOpen] = useState(false)
  return <details className={styles.task} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className={styles.summary}>Zadatak {number}</summary>
    {open && <div className={styles.body}>
      <p className={styles.label}>Tvoj predani odgovor</p>
      <QuestionRenderer question={question} value={responseForQuestion(question, responses)} disabled onChange={() => {}} notebook={notebook} notebookScope={notebookScope} listeningMode="review" />
      {leaves(question).map((leaf,index) => {
        const label=leaf===question?number:/^\d+(?:\.\d+)*$/.test(leaf.id)?leaf.id:`${number}.${index+1}`
        if (grading) {
          const manual = grading.manualReview?.[leaf.id]
          const score = grading.scores?.[leaf.id]
          const official = grading.officialReview?.[leaf.id]
          return <section key={leaf.id} className={styles.key} aria-label={`Ishod zadatka ${label}`}>
            <h3>{label} · {manual ? 'Čeka ručnu procjenu' : score === true ? 'Točno' : score === false ? 'Nije potpuno točno' : 'Bez automatske procjene'}</h3>
            {manual && <>
              <p className={styles.pending}>Najviše {manual.points ?? leaf.points} bodova.</p>
              {typeof manual.resultCorrect === 'boolean' && <p>{manual.resultCorrect ? 'Konačni rezultat je točan.' : 'Konačni rezultat nije prepoznat kao točan. Usporedi ga sa službenim.'}</p>}
              {Array.isArray(manual.rubric) && manual.rubric.length > 0
                && <Criteria rubric={manual.rubric} met={selfCheck[leaf.id] ?? []} onToggle={item => onSelfCheck(leaf.id, item)} />}
              {typeof manual.modelAnswer === 'string' && <p className={styles.text}><RichText text={manual.modelAnswer} /></p>}
            </>}
            {official?.answer && <>
              <p className={styles.label}>{official.answer.source === 'official' ? 'Službeni odgovor' : 'Odgovor iz sadržaja'}</p>
              <p className={styles.text} lang={leaf.language}><RichText text={keyText({ ...leaf, answer: official.answer })} /></p>
            </>}
            <Explanation explanation={official?.explanation} />
          </section>
        }
        const official = leaf.answer?.source === 'official'
        const rubric = leaf.answer?.kind === 'rubric'
        return <section key={leaf.id} className={styles.key} aria-label={`Ključ zadatka ${label}`}>
          <h3>{label} · {official ? rubric ? 'Službeni ključ i rubrika' : 'Službeni ključ' : rubric ? 'Rubrika iz sadržaja' : 'Ključ iz sadržaja'}</h3>
          {rubric && <p className={styles.pending}>Čeka ručnu procjenu · najviše {leaf.points} {leaf.points === 1 ? 'bod' : 'bodova'}. Usporedba s rubricom ne dodjeljuje bodove.</p>}
          <p className={styles.text} lang={leaf.language}><RichText text={keyText(leaf)} /></p>
          {official && leaf.sourceRef?.keyPdfPage && <p className={styles.reference}>Službeni ključ · PDF stranica {leaf.sourceRef.keyPdfPage}</p>}
          {leaf.answer?.acceptedSource === 'maturiraj-adapted' && <p className={styles.reference}>Automatska provjera koristi prilagođene varijante zapisa. Drukčije formuliran točan odgovor može ostati neprepoznat; usporedi ga sa službenim ključem.</p>}
          {leaf.explanation && <Explanation explanation={leaf.explanation} />}
        </section>
      })}
    </div>}
  </details>
}

export default function ExamReview({ exam, responses, notebooks = {}, notebookScope, grading }) {
  // Prepoznat konačni rezultat unaprijed označi zadnji kriterij; učenik ga može poništiti.
  const [selfCheck, setSelfCheck] = useState(() => Object.fromEntries(Object.entries(grading?.manualReview ?? {})
    .filter(([, manual]) => manual.resultCorrect && manual.rubric?.length).map(([id, manual]) => [id, [manual.rubric.length - 1]])))
  const toggle = (id, item) => setSelfCheck(previous => {
    const met = previous[id] ?? []
    return { ...previous, [id]: met.includes(item) ? met.filter(entry => entry !== item) : [...met, item] }
  })
  const estimate = Object.entries(selfCheck).reduce((sum, [id, met]) => sum
    + met.reduce((points, item) => points + grading.manualReview[id].rubric[item].points, 0), 0)
  return <section className={styles.review} aria-label="Pregled predanih odgovora">
    <h2>Pregled odgovora</h2>
    <p className={styles.intro}>{grading ? 'Otvori zadatak za ishod predaje i kriterije ručne procjene.' : 'Otvori zadatak i usporedi predani odgovor s ključem. Ovaj pregled ne mijenja rezultat.'}</p>
    {grading?.explanationsLocked && <p className={styles.intro}>Objašnjenja uz zadatke dio su plaćenog paketa. <a href="/pro?from=discere">Pogledaj pakete</a></p>}
    {estimate > 0 && <p className={styles.pending} role="status">Uz tvoju procjenu: {Math.round((grading.earnedPoints + estimate) * 100) / 100} od {grading.maxPoints} bodova. Spremljeni rezultat ostaje isti.</p>}
    {exam.questions.map((question, index) => <ReviewedQuestion key={question.id} question={question} number={/^\d+$/.test(question.id) ? question.id : index+1} responses={responses} notebook={notebooks[question.id]} notebookScope={notebookScope} grading={grading} selfCheck={selfCheck} onSelfCheck={toggle} />)}
  </section>
}
