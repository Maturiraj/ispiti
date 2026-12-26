import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { examLoaders } from '@/content/simulator/mat/exam-loaders'
import { matAdapter } from '@/lib/exam-secrets/subjects/mat'
import { fingerprint, neutralFigure, NEUTRAL_FIGURES } from '@/lib/exam-secrets/subjects/mat-figures'

/**
 * Javne slike matematike. `reviewed-figures.json` su otisci slika koje je netko pogledao.
 * Nova ili promijenjena slika ruši test: iscrtaj je, usporedi sa zadatkom i tek tada upiši otisak.
 */
const reviewed = JSON.parse(readFileSync(path.resolve(__dirname, 'reviewed-figures.json'), 'utf8'))
/** Odgovor je jedan od redaka tablice ili legende koji su svi na službenoj slici. */
const LISTED_ANSWER = new Set(['2024_jesen_B__30.2', '2025_jesen_A__21', '2025_jesen_B__22'])

async function publicFigures() {
  const out = []
  for (const key of Object.keys(examLoaders)) {
    const { qs } = await matAdapter.loadPublic(key)
    const secrets = await matAdapter.loadSecrets(key)
    for (const q of qs) if (q.figure) out.push({ name: `${key}__${q.id.replace(/,/g, '.')}`, q, sol: secrets[q.id].sol, svg: q.figure })
  }
  return out
}

const texts = (svg) => [...svg.matchAll(/<text\b([^>]*)>(.*?)<\/text>/g)]
  .map(([, attributes, body]) => ({ attributes, text: body.replace(/<[^>]*>/g, '') }))
const plain = (value) => String(value ?? '').toLowerCase().replace(/&[a-z]+;/g, '').replace(/−/g, '-').replace(/[\s·*;]/g, '')

/** Oznake koje odaju odgovor. Vraća popis razloga. */
export function giveaways({ q, sol, svg }) {
  const labels = texts(svg)
  const found = []
  if (labels.some(({ text }) => /[✓✔✅]/.test(text))) found.push('kvačica')

  const options = labels.filter(({ text }) => /^[A-E][.)]?$/.test(text.trim()))
  const colors = options.map(({ attributes }) => attributes.match(/fill="([^"]*)"/)?.[1])
  // Kad svaka opcija ima svoju boju, nijedna nije istaknuta; kad se izdvaja samo jedna, jest.
  if (q.type === 'mc' && options.length >= 3 && new Set(colors).size === 2
    && colors.some((color) => colors.filter((other) => other === color).length === 1)) found.push('jedna istaknuta opcija')

  const right = plain(q.type === 'mc' ? q.opts['ABCDE'.indexOf(sol.cl)] : sol.ans)
  // Kratak zapis (broj, slovo) redovito je i oznaka na osi, a zadani podatak smije biti na slici.
  // Znamenka ispred znači drugi broj (13,50 nije 50).
  const shows = (text, value) => new RegExp(`(^|[^\\d,.])${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(plain(text))
  if (right.length >= 3 && !shows(q.q, right) && labels.some(({ text }) => shows(text, right))) {
    const others = q.type === 'mc' ? q.opts.map(plain).filter((option) => option !== right) : []
    if (!others.some((option) => labels.some(({ text }) => shows(text, option)))) found.push('natpis s odgovorom')
  }
  return found
}

describe('javne slike matematike', () => {
  it('svaka je pregledana, a pregledani popis nema viška', async () => {
    const current = Object.fromEntries((await publicFigures()).map(({ name, svg }) => [name, fingerprint(svg)]))
    expect(current).toEqual(reviewed)
  })

  it('nijedna nema kvačicu, istaknutu opciju ni natpis s odgovorom', async () => {
    const found = (await publicFigures()).filter(({ name }) => !LISTED_ANSWER.has(name)).flatMap((figure) => giveaways(figure).map((why) => `${figure.name}: ${why}`))
    expect(found).toEqual([])
  })

  it('svako pravilo dorade pogađa svoj izvor i mijenja sliku', async () => {
    for (const name of Object.keys(NEUTRAL_FIGURES)) {
      const [key, id] = name.split('__')
      const question = (await matAdapter.loadPublic(key)).qs.find((q) => q.id.replace(/,/g, '.') === id)
      const { sol } = (await matAdapter.loadSecrets(key))[question.id]
      expect(question.figure, name).toBeTruthy()
      expect(fingerprint(sol.svg), name).toBe(NEUTRAL_FIGURES[name].source)
      expect(question.figure, name).toBe(neutralFigure(name, sol.svg))
      expect(question.figure, name).not.toBe(sol.svg)
      expect(neutralFigure(name, `${sol.svg}<g></g>`), name).toBeNull()
    }
  })

  it('provjera prepoznaje svaku vrstu oznake', () => {
    const q = { type: 'mc', q: 'Pitanje', opts: ['12 cm', '15 cm', '17 cm', '19 cm'] }
    const letters = (green) => ['A.', 'B.', 'C.', 'D.'].map((l) => `<text fill="${l === green ? 'var(--green)' : 'red'}">${l}</text>`).join('')
    const check = (svg) => giveaways({ q, sol: { cl: 'B' }, svg })
    expect(check('<text>A ✓</text>')).toEqual(['kvačica'])
    expect(check(letters('B.'))).toEqual(['jedna istaknuta opcija'])
    expect(check('<text x="1">d = 15 cm</text>')).toEqual(['natpis s odgovorom'])
    expect(check(letters() + '<text>12 cm</text><text>15 cm</text>')).toEqual([])
  })
})
