import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { loadOfficial, scanDelivered, SUBJECTS } from '../../scripts/qa/provjeri-gotovu-aplikaciju.mjs'

const question = { id: '1', q: 'Koji od navedenih gradova leži na ušću Neretve?', opts: ['Opuzen', 'Ploče'], sol: { cl: 'B' }, exp: 'Ploče su lučki grad na samom ušću rijeke Neretve u Jadransko more, a Opuzen leži uzvodno.' }
const { sol, exp, ...open } = question
// Kratki zadaci daju samo niz odgovora: nemaju ni objašnjenje ni prepoznatljiv tekst.
const LETTERS = [...'BCADDBACABDC']
const short = LETTERS.map((cl, i) => ({ id: String(i + 2), q: `Zadatak ${i + 2}`, sol: { cl } }))
const passage = 'Dugačak polazni tekst koji učenik vidi uz zadatak i koji objašnjenje doslovno navodi na samom početku svoje rečenice.'
const quoting = { id: '30', q: 'Pitanje uz tekst', ctx: passage, sol: { cl: 'A' }, exp: `${passage} Zato je točan prvi od ponuđenih odgovora, a ostali se odnose na drugi odlomak.` }
const official = { proba: [{ qs: [question, ...short, quoting] }] }
let root
const write = (file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), text)
}
const found = async () => (await scanDelivered({ root, official })).files.proba

beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'gotova-')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

it.each([
  ['JSON', JSON.stringify(question)],
  ['JSON u tekstu skripte', JSON.stringify(JSON.stringify(question))],
  ['JS s \\u zapisom', `x={exp:"${exp.replace(/[^ -~]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))}"}`],
  ['samo razrada', `<p>${exp}</p>`],
  ['samo ključ uz zadatak', `x={q:"${open.q}",sol:{cl:"B"}}`],
  ['ključ nakon drugog polja', `x={q:"${open.q}",sol:{points:1,cl:"B"}}`],
  ['ključ kao slovo', `x={q:"${open.q}",sol:"B"}`],
  ['ključ izravno na zadatku', `x={q:"${open.q}",cl:"B"}`],
  ['kanonski zapis', `x={q:"${open.q}",answer:{type:"mc",correct:["B"]}}`],
  ['višestruki zapis', JSON.stringify(JSON.stringify(JSON.stringify({ q: open.q, sol })))],
  ['HTML zapis', `<p>${exp.replace(/[^ -~]/g, c => `&#${c.charCodeAt(0)};`)}</p>`],
  ['mapa odgovora bez zadataka', JSON.stringify(Object.fromEntries(short.map(q => [q.id, q.sol.cl])))],
  ['popis slova bez zadataka', JSON.stringify(LETTERS)],
  ['kraj objašnjenja koje počinje navodom', JSON.stringify({ t: quoting.exp })],
])('pronalazi rješenje: %s', async (_, text) => {
  write('.next/static/chunks/a.js', text)
  expect(await found()).toEqual(['.next/static/chunks/a.js'])
})

it('pregledava public/ i iscrtane stranice, a poslužiteljske module ne', async () => {
  write('public/sim/a.html', exp)
  write('.next/server/app/stranica.html', exp)
  write('.next/server/app/route.js', exp)
  expect((await found()).sort()).toEqual(['.next/server/app/stranica.html', 'public/sim/a.html'])
})

it.each(['public/ispit.md', 'public/ISPIT.JSON', 'public/ispit.xml', 'public/ispit', '.next/static/a.ts'])('čita i %s', async file => {
  write(file, exp)
  expect(await found()).toEqual([file])
})

it('datoteka koju ne može pročitati ruši provjeru, a slika ne', async () => {
  write('public/ispit.pdf', '%PDF')
  write('public/nepoznato.bin', 'a\0b')
  write('public/slika.webp', 'a\0b')
  const { files, unreadable } = await scanDelivered({ root, official })
  expect(files.proba).toEqual([])
  expect(unreadable.sort()).toEqual(['public/ispit.pdf', 'public/nepoznato.bin'])
})

it('polazni tekst koji objašnjenje navodi ne otkriva rješenje', async () => {
  write('public/tekst.json', JSON.stringify({ q: quoting.q, ctx: passage }))
  expect(await found()).toEqual([])
})

it('zadatak bez rješenja i kviz iz skripte prolaze', async () => {
  write('.next/static/a.js', JSON.stringify(open))
  write('.next/static/b.js', 'x={q:"Drugo pitanje iz skripte koje nije na maturi?",sol:{cl:"A"}}')
  expect(await found()).toEqual([])
})

it('predmet bez podataka za usporedbu ne prolazi tiho', async () => {
  await expect(scanDelivered({ root, official: { proba: [] } })).rejects.toThrow('nema podataka')
})

it.each(SUBJECTS)('%s ima službene podatke za usporedbu', async subject => {
  const items = await loadOfficial(subject, process.cwd())
  expect(items.length).toBeGreaterThan(0)
  await expect(scanDelivered({ root, official: { [subject]: items } })).resolves.toMatchObject({ checked: 0 })
})
