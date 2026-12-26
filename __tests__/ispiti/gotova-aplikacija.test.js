import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { loadOfficial, scanDelivered, SUBJECTS } from '../../scripts/qa/provjeri-gotovu-aplikaciju.mjs'

const question = { id: '1', q: 'Koji od navedenih gradova leži na ušću Neretve?', opts: ['Opuzen', 'Ploče'], sol: { cl: 'B' }, exp: 'Ploče su lučki grad na samom ušću rijeke Neretve u Jadransko more, a Opuzen leži uzvodno.' }
const { sol, exp, ...open } = question
const official = { proba: [{ qs: [question] }] }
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
