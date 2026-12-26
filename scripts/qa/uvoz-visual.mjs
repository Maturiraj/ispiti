// Prolaz kroz uvezeni ispit u pregledniku, na 390 i 1280 px (scripts/qa/UVOZ-ISPITA.md).
// Provjerava da rješenje ne stigne u preglednik prije predaje, da se nacrt nastavlja
// i da poslužitelj daje sve bodove koji se ocjenjuju automatski.
//
//   node scripts/qa/uvoz-visual.mjs --predmet fizika --id fiz --ispit 2026_jesen --tajno <mapa> --out <mapa>
//
// Aplikacija mora raditi s NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321,
// ključevima oblika JWT i istom putanjom u ISPITNA_BAZA_TAJNO.
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { startMockSupabase, makeSession, mockState, MOCK_URL } from './hrv-sim-mock-supabase.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const opcija = (naziv, zadano) => process.argv.includes(naziv) ? process.argv[process.argv.indexOf(naziv) + 1] : zadano
const BASE = opcija('--base', 'http://localhost:3000')
const slug = opcija('--predmet')
const id = opcija('--id')
const key = opcija('--ispit')
const out = opcija('--out', './.qa-shots')
const tajni = JSON.parse(readFileSync(path.join(opcija('--tajno'), id, `${key}.json`), 'utf8'))
const TAJNO = /"(?:answer|explanation|solution|rubric|transcript|correct|accepted)"\s*:/
mkdirSync(out, { recursive: true })

const mock = await startMockSupabase()
const browser = await chromium.launch()
const greske = []
const provjeri = (uvjet, poruka) => { console.log(`${uvjet ? 'U redu' : 'PAD   '}  ${poruka}`); if (!uvjet) greske.push(poruka) }

for (const width of [390, 1280]) {
  mockState.reset()
  const context = await browser.newContext({ viewport: { width, height: 844 }, deviceScaleFactor: 2 })
  const raw = JSON.stringify(makeSession(opcija('--paket', 'free')))
  const cookie = `sb-${new URL(MOCK_URL).hostname.split('.')[0]}-auth-token`
  await context.addInitScript(([name, value]) => { try { localStorage.setItem(name, value) } catch {} }, [cookie, raw])
  await context.addCookies([{ name: cookie, value: encodeURIComponent(raw), url: BASE }])
  const page = await context.newPage()
  const curenje = []
  let predano = false
  page.on('response', async response => {
    if (!/\/api\/sim\/|\.json|\.js/.test(response.url()) || predano) return
    const body = await response.text().catch(() => '')
    if (response.url().includes('/api/sim/') && TAJNO.test(body)) curenje.push(response.url())
  })
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))
  const snimi = naziv => page.screenshot({ path: path.join(out, `${id}-${width}-${naziv}.png`), fullPage: true })

  await page.goto(`${BASE}/discere/${slug}`, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: /otvori/i }).first().waitFor({ timeout: 20000 })
  await snimi('popis')
  const odgovorIspita = page.waitForResponse(response => response.url().includes(`/exam/${key}`))
  await page.getByRole('button', { name: /otvori/i }).first().click()
  const { qs } = await (await odgovorIspita).json()
  const izbornik = page.getByRole('combobox', { name: 'Idi na zadatak' })
  let preljev = []
  for (const [index, question] of qs.entries()) {
    await izbornik.selectOption(String(index))
    const zadatak = page.locator(`[data-question-id="${question.id}"]`).first()
    await zadatak.waitFor()
    if (question.type === 'mc') await zadatak.locator('input[type=radio]').nth(question.options.findIndex(option => option.id === tajni[question.id].answer.correct[0])).check()
    else if (question.type === 'essay') {
      await zadatak.locator('textarea').fill('Probni postupak')
      if (question.responseMode === 'calculation') await zadatak.getByLabel('Odgovor').fill(tajni[question.id].answer.result.accepted[0])
    }
    await page.evaluate(() => Promise.all([...document.images].map(image => { image.loading = 'eager'; return image.decode().catch(() => {}) })))
    const stanje = await page.evaluate(() => ({ sirina: document.documentElement.scrollWidth - window.innerWidth, slike: [...document.images].filter(image => !image.naturalWidth).length }))
    if (stanje.sirina > 0 || stanje.slike) preljev.push(`${question.id} (${stanje.sirina} px, slika ${stanje.slike})`)
    await snimi(`zadatak-${String(index + 1).padStart(2, '0')}`)
  }
  provjeri(!preljev.length, `${width} px: zadaci stanu u širinu i sve slike su učitane ${preljev.join(', ')}`)

  const formule = page.getByRole('button', { name: 'Knjižica formula' })
  if (await formule.count()) {
    await formule.click()
    await page.waitForFunction(() => [...document.querySelectorAll('dialog img')].slice(0, 1).every(image => image.naturalWidth))
    await page.screenshot({ path: path.join(out, `${id}-${width}-formule.png`) })
    await page.getByRole('button', { name: 'Zatvori' }).click()
  }

  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('button', { name: /otvori/i }).first().click()
  await izbornik.waitFor()
  provjeri((await izbornik.locator('option').allTextContents()).every(text => text.includes('✓')), `${width} px: nakon osvježavanja svi su odgovori sačuvani`)
  provjeri(!curenje.length, `${width} px: prije predaje nijedan odgovor poslužitelja ne nosi rješenje`)

  await izbornik.selectOption(String(qs.length - 1))
  await page.getByRole('button', { name: 'Predaj ispit' }).click()
  predano = true
  const ocjena = page.waitForResponse(response => response.url().includes('/grade'))
  await page.getByRole('button', { name: 'Potvrdi predaju' }).click()
  const rezultat = await (await ocjena).json()
  await page.getByText('Rezultat je spremljen.').waitFor()
  provjeri(rezultat.summary?.earnedPoints === rezultat.summary?.autoPossiblePoints, `${width} px: automatski bodovi ${rezultat.summary?.earnedPoints}/${rezultat.summary?.autoPossiblePoints}, ukupno ${rezultat.summary?.maxPoints}`)
  provjeri(mockState.simProgress.length === 1, `${width} px: poslužitelj je spremio jedan rezultat`)
  const redci = page.locator('summary', { hasText: 'Zadatak' })
  await redci.first().click()
  await redci.last().click()
  if (qs.at(-1).type === 'essay') {
    // Prepoznati rezultati već nose zadnji kriterij; ovdje se dodaje još prvi kriterij zadnjeg zadatka.
    const bodovi = tajni[qs.at(-1).id].answer.rubric[0].points + qs.filter(question => question.responseMode === 'calculation')
      .reduce((sum, question) => sum + tajni[question.id].answer.rubric.at(-1).points, 0)
    await page.locator('details').last().getByRole('checkbox').first().check()
    const zbroj = await page.getByText(/^Uz tvoju procjenu/).textContent()
    provjeri(zbroj.includes(` ${rezultat.summary.earnedPoints + bodovi} od ${rezultat.summary.maxPoints} `), `${width} px: samoprocjena se zbraja s automatskim bodovima`)
  }
  await snimi('rezultat')
  await page.locator('details').last().screenshot({ path: path.join(out, `${id}-${width}-kriteriji.png`) })
  provjeri(!pageErrors.length, `${width} px: bez pogrešaka u pregledniku ${pageErrors.join(' | ')}`)
  await context.close()
}
await browser.close()
mock.close()
process.exit(greske.length ? 1 : 0)
