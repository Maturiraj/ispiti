import 'server-only'
import { catalog, latestSummer, subjects } from '@/lib/exam-secrets/summer'
import { createClient } from '@/lib/supabase/server'
import { getDiscereSubject } from '@/lib/discere/subject-registry'
import { redirect } from 'next/navigation'
import { NAV_PATHS, signInPath } from '@/components/layout/navigation'
import nav from '@/components/layout/Nav.module.css'
import { MissingFigure, StaticFigure } from '@/components/simulator/mat/viz/static-figure'
import GuestExam from './GuestExam'
import styles from './guest.module.css'

export const metadata = { title:'Isprobaj maturu bez prijave' }

export default async function Page({searchParams}) {
  const { predmet } = await searchParams
  const subject = Object.hasOwn(subjects,predmet) && typeof predmet === 'string' ? predmet : null
  const db = await createClient()
  const {data} = await db.auth.getUser()
  if (data.user) redirect(subject ? getDiscereSubject(subject).route : '/discere')
  const rows = subject ? await catalog(subject) : []
  const active = latestSummer(rows)
  const figures = {}
  if (active && subject === 'mat') {
    const {matAdapter} = await import('@/lib/exam-secrets/subjects/mat')
    const {qs} = await matAdapter.loadPublic(active)
    for (const {id, figure, figureMissing} of qs) {
      if (figure) figures[id] = <StaticFigure svg={figure} />
      else if (figureMissing) figures[id] = <MissingFigure />
    }
  }
  const login = signInPath(subject ? getDiscereSubject(subject).route : '/discere/gost')
  return <>
    <nav className={`nav ${nav.bar}`} aria-label="Glavna navigacija">
      <a className={nav.brand} href={NAV_PATHS.home}>
        <img className={nav.logo} src="/brand/logo-tamna-podloga.svg" alt="maturiraj.hr" width="136" height="32" />
      </a>
      <a className={nav.trigger} href="/skripte">Skripte</a>
      <a className={nav.primary} href={login}>Prijava</a>
    </nav>
    <main className={styles.page}>
    <a href={subject ? '/discere/gost' : '/'}>← {subject ? 'Svi predmeti' : 'Naslovnica'}</a>
    <h1>{subject ? subjects[subject] : 'Isprobaj maturu'}</h1>
    {!subject ? <>
      <p>Riješi najnoviji provjereni ljetni rok bez prijave. Nakon predaje vidjet ćeš ocjenu i bodove.</p>
      {Object.entries(subjects).map(([id,name]) =>
        <a className={styles.row} key={id} href={'/discere/gost?predmet='+id}>{name} →</a>)}
    </> : <>
      {active && <GuestExam key={active} subject={subject} examKey={active} figures={figures} login={login} />}
      <h2>Ostali rokovi</h2>
      <p>Uz besplatan račun dostupni su svi ispiti.</p>
      {rows.filter(row=>row.key !== active).sort((a,b)=>b.year-a.year).map(row =>
        <a className={styles.row} key={row.key} href={login}>
          {row.year}. · {row.season} {row.level} · Prijava
        </a>)}
    </>}
  </main></>
}
