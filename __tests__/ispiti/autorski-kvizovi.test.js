import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AUTHOR_QUIZ_DIRS, scanSecretKeys } from '../../scripts/security/exam-secret-scan.mjs'
import { scanAuthorQuizzes } from '../../scripts/qa/autorski-kvizovi.mjs'
import { loadOfficial, SUBJECTS } from '../../scripts/qa/provjeri-gotovu-aplikaciju.mjs'

const DIR = 'app/skripte/data/hrv-components/'
const official = { proba: [{ qs: [
  { q: 'Koji od navedenih gradova leži na ušću rijeke Neretve?', opts: ['Opuzen', 'Ploče'], sol: { cl: 'B' }, exp: 'Ploče su lučki grad na samom ušću rijeke Neretve u Jadransko more, a Opuzen leži uzvodno.' },
  { q: 'Što je cezura?', opts: ['Stanka u stihu', 'Vrsta rime'], sol: { cl: 'A' } },
] }] }

describe('usporedba s namještenim ispitom', () => {
  let root
  const scan = async source => {
    mkdirSync(path.join(root, DIR), { recursive: true })
    writeFileSync(path.join(root, DIR, 'poglavlje01.jsx'), source)
    return (await scanAuthorQuizzes({ root, official })).matches
  }
  const hit = [{ file: `${DIR}poglavlje01.jsx`, subject: 'proba' }]
  beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'kviz-')) })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it.each([
    ['isti zadatak', `const k=[{q:"Koji od navedenih gradova leži na ušću rijeke Neretve?",o:["X","Y"],a:1}]`],
    ['drugi razmaci i navodnici', "const k=[{ pitanje: 'Koji  od navedenih gradova\\n leži na ušću rijeke Neretve?' }]"],
    ['prepisana razrada', `<p>Ploče su lučki grad na samom ušću rijeke Neretve u Jadransko more, a Opuzen leži uzvodno.</p>`],
    ['kratko pitanje s istim odgovorima', `const k=[{q:"Što je cezura?",opts:["Vrsta rime","Stanka u stihu"],a:1}]`],
  ])('pada: %s', async (_, source) => {
    expect(await scan(source)).toEqual(hit)
  })

  it('autorski zadatak i kratko pitanje s drugim odgovorima prolaze', async () => {
    expect(await scan(`const k=[{q:"Što je cezura?",opts:["Predah","Strofa"],a:0},{q:"Koja rijeka teče kroz Metković?",opts:["Neretva","Sava"],sol:{cl:"A"}}]`)).toEqual([])
  })

  it('izuzeta je samo popisana mapa', async () => {
    const quiz = 'export const k=[{q:"Autorsko pitanje",opts:["a"],sol:{cl:"A"}}]'
    await scan(quiz)
    const other = path.join(root, 'app/skripte/data/novi-predmet')
    mkdirSync(other, { recursive: true })
    writeFileSync(path.join(other, 'p01.js'), quiz)
    expect(Object.keys((await scanSecretKeys({ root })).files)).toEqual(['app/skripte/data/novi-predmet/p01.js'])
  })
})

it('popis mapa je izričit', () => {
  expect(AUTHOR_QUIZ_DIRS).toEqual(['bio', 'eng', 'hrv-components', 'kem', 'mat', 'sociologija'].map(name => `app/skripte/data/${name}/`))
})

it('u skriptama nema zadataka ni razrade iz službenih ispita', async () => {
  const exams = {}
  for (const subject of SUBJECTS) exams[subject] = await loadOfficial(subject, process.cwd())
  const { checked, matches } = await scanAuthorQuizzes({ root: process.cwd(), official: exams })
  expect(checked).toBeGreaterThan(100)
  expect(matches).toEqual([])
}, 120_000)
