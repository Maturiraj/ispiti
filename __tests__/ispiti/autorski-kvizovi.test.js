import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadAuthorScopes, scanSecretKeys } from '../../scripts/security/exam-secret-scan.mjs'
import { loadOfficial, matcher, officialSubjects, scanAuthorQuizzes } from '../../scripts/qa/autorski-kvizovi.mjs'

const SUBJECT = 'app/skripte/data/proba'
const FILE = `${SUBJECT}/poglavlja/p01.js`
const LONG = 'Pročitajte opis putovanja od Metkovića do mora, a zatim odredite kojim redom putnik prolazi kroz naselja uz rijeku i na kojoj se obali nalazi svako od njih.'
const official = { proba: [{ qs: [
  { q: 'Koji od navedenih gradova leži na ušću rijeke Neretve?', opts: ['Opuzen', 'Ploče'], sol: { cl: 'B' }, exp: 'Ploče su lučki grad na samom ušću rijeke Neretve u Jadransko more, a Opuzen leži uzvodno.' },
  { q: LONG },
  { q: 'Što je cezura?', opts: ['Stanka u stihu', 'Vrsta rime'], sol: { cl: 'A' } },
  { q: 'Izračunajte x+2 za x=5.', sol: { ans: '7,00' } },
  ...'BADCABDCABCD'.split('').map((cl, i) => ({ id: String(i), sol: { cl } })),
] }] }

let root
const write = (file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), text)
}
const mark = (value = { autorski: true, opseg: ['poglavlja'] }) => write(`${SUBJECT}/autorski.json`, typeof value === 'string' ? value : JSON.stringify(value))
beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'kviz-')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('službeni sadržaj pada i kad je označen kao autorski', () => {
  const scan = async (source, file = FILE) => {
    write(file, source)
    mark()
    return (await scanAuthorQuizzes({ root, official })).matches
  }
  it.each([
    ['isti zadatak u obliku lekcije', "{ q: 'Koji od navedenih gradova leži na ušću rijeke Neretve?', o: ['X', 'Y'], t: 1, exp: 'Zašto.' }"],
    ['drugi razmaci, oznake i velika slova', '{ pitanje: "KOJI  od <b>navedenih</b> gradova\\n leži na ušću rijeke Neretve" }'],
    ['duži zadatak s promijenjenim početkom', `{ q: 'Pažljivo ${LONG.slice(20)}' }`],
    ['prepisana razrada', '<p>Ploče su lučki grad na samom ušću rijeke Neretve u Jadransko more, a Opuzen leži uzvodno.</p>'],
    ['kratko pitanje, odgovori drugim redom', "{ q: 'Što je cezura?', o: ['Vrsta rime', 'Stanka u stihu'], t: 1 }"],
    ['kratko pitanje, odgovori ispred', "{ opcije: [{ text: 'A. Stanka u stihu' }, { text: 'B. Vrsta rime' }], q: 'Što je cezura?' }"],
    ['kratko pitanje s upisanim odgovorom', "{ q: 'Izračunajte x+2 za x=5.', odgovor: '7,00' }"],
    ['samo niz odgovora', `{ k: [${'BADCABDCABCD'.split('').map(cl => `{ cl: '${cl}' }`)}] }`],
  ])('%s', async (_, source) => {
    expect(await scan(`export default [${source}]`)).toEqual([{ file: FILE, subject: 'proba' }])
  })
  it('i u HTML-u i JSON-u, kao što ih broji sloj B', async () => {
    const file = `${SUBJECT}/poglavlja/slike/p.html`
    expect(await scan('Koji od navedenih gradova leži na ušću rijeke Neretve?', file)).toEqual([{ file, subject: 'proba' }])
  })
  it('autorski zadatak i kratko pitanje s drugim odgovorima prolaze', async () => {
    expect(await scan("export default [{ q: 'Što je cezura?', o: ['Predah', 'Strofa'], t: 0 }, { q: 'Izračunajte x-2 za x=5.', odgovor: '3' }, { q: 'Koja rijeka teče kroz Metković?', o: ['Neretva', 'Sava'], t: 0 }]")).toEqual([])
  })
})

describe('oznaka izuzima samo ono što navodi', () => {
  const quiz = 'export default [{ q: "Autorsko pitanje", o: ["a"], t: 0, exp: "Zašto.", sol: { cl: "A" } }]'
  const counted = async () => Object.keys((await scanSecretKeys({ root })).files)

  it('bez oznake se broji kao dosad', async () => {
    write(FILE, quiz)
    expect(await counted()).toEqual([FILE])
  })
  it('ostale datoteke predmeta i drugi predmeti i dalje se broje', async () => {
    const others = [`${SUBJECT}/meta.js`, `${SUBJECT}/poglavlja-stara/p01.js`, 'app/skripte/data/drugi/poglavlja/p01.js']
    for (const file of [FILE, ...others]) write(file, quiz)
    mark()
    expect((await counted()).sort()).toEqual(others.sort())
  })
  it('oznaka izvan podataka skripata ne vrijedi', async () => {
    write('content/proba/autorski.json', JSON.stringify({ autorski: true, opseg: ['exams'] }))
    write('content/proba/exams/e.json', '{"q":"x","sol":{"cl":"A"}}')
    write('app/discere/autorski.json', JSON.stringify({ autorski: true, opseg: ['data'] }))
    write('app/discere/data/e.js', quiz)
    expect((await counted()).sort()).toEqual(['app/discere/data/e.js', 'content/proba/exams/e.json'])
  })
  it.each([
    ['nije JSON', '{'],
    ['bez potvrde', { opseg: ['poglavlja'] }],
    ['potvrda nije true', { autorski: 'da', opseg: ['poglavlja'] }],
    ['bez opsega', { autorski: true }],
    ['prazan opseg', { autorski: true, opseg: [] }],
    ['cijela mapa', { autorski: true, opseg: ['.'] }],
    ['izlaz iz mape', { autorski: true, opseg: ['../drugi'] }],
    ['izlaz iz podmape', { autorski: true, opseg: ['poglavlja/../../drugi'] }],
    ['apsolutna putanja', { autorski: true, opseg: ['/etc'] }],
    ['nepostojeći opseg', { autorski: true, opseg: ['poglavlje'] }],
  ])('neispravna oznaka ruši provjeru: %s', async (_, value) => {
    write(FILE, quiz)
    mark(value)
    await expect(loadAuthorScopes(root)).rejects.toThrow('autorski.json')
    await expect(scanSecretKeys({ root })).rejects.toThrow('autorski.json')
  })
})

it('`alt` se ne broji samo u javnom ispitu', async () => {
  const exam = '{"q":"Pitanje","assets":[{"alt":"Karta"}]}'
  const others = ['content/proba/exams/stari/e.json', 'content/proba/e.json', 'app/discere/e.json']
  for (const file of ['content/proba/exams/e.json', ...others]) write(file, exam)
  write('content/proba/exams/kljuc.json', '{"q":"Pitanje","alt":"Karta","sol":{"cl":"A"}}')
  expect((await scanSecretKeys({ root })).files).toEqual({ ...Object.fromEntries(others.map(file => [file, 1])), 'content/proba/exams/kljuc.json': 2 })
})

describe('stvarni ispiti iz aplikacije', () => {
  it('svaki predmet: preneseni zadatak se prepoznaje', async () => {
    const subjects = await officialSubjects(process.cwd())
    expect(subjects).toEqual(expect.arrayContaining(['eng', 'hrv', 'mat', 'soc']))
    const weak = []
    for (const subject of subjects) {
      const exams = await loadOfficial(subject, process.cwd())
      const check = matcher(exams)
      let total = 0
      let found = 0
      const walk = value => {
        if (!value || typeof value !== 'object') return
        const q = value.q ?? value.prompt
        if (typeof q === 'string') {
          const o = (value.opts ?? value.options ?? []).map(option => option?.text ?? option)
          total += 1
          if (check.matches(`{ q: ${JSON.stringify(q)}, o: ${JSON.stringify(o)}, t: 0, odgovor: ${JSON.stringify(value.sol?.ans ?? '')} }`)) found += 1
        }
        Object.values(value).forEach(walk)
      }
      walk(exams)
      // Preostaju samo vrlo kratka pitanja bez ponuđenih odgovora.
      if (!total || found / total < 0.98) weak.push(`${subject}: ${found}/${total}`)
    }
    expect(weak).toEqual([])
  }, 60_000)

  it('u označenim skriptama nema službenih zadataka ni razrade', async () => {
    const root = process.cwd()
    const exams = {}
    for (const subject of await officialSubjects(root)) exams[subject] = await loadOfficial(subject, root)
    expect((await scanAuthorQuizzes({ root, official: exams })).matches).toEqual([])
  }, 60_000)
})
