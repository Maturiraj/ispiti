// Uvoz ispita iz privatne ispitne baze u zajednički kostur (scripts/qa/UVOZ-ISPITA.md).
//
//   node scripts/qa/uvezi-ispit.mjs <ispit.jsonl | mapa predmeta | ispitna-baza> --javno <mapa> --tajno <mapa>
//   node scripts/qa/uvezi-ispit.mjs <ispit.jsonl | mapa predmeta> --provjeri
//
// Javni dio: content/<predmet>/exams/<ključ>.json, slike u public/sim/<predmet>/<ključ>/
//            i popis content/discere/<predmet>/index.json.
// Tajni dio: <predmet>/<ključ>.json u mapi koju aplikacija čita preko ISPITNA_BAZA_TAJNO.
//
// Ništa se ne zapisuje dok cijeli ispit ne prođe provjeru. Skripta ne nagađa:
// zadatak, odgovor, bod ili slika koji nedostaju ruše uvoz.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateExam } from '../../lib/discere/exam-schema.js'
import { richTextErrors } from '../../lib/discere/rich-text.js'
import { buildPublicExam, buildSecrets, serializeArtifact } from '../gen-discere-exams.mjs'
import { izBaze, jeZapisBaze } from './zapis-baze.mjs'
import { countSecretKeys } from '../security/exam-secret-scan.mjs'

/** Oznake iz repozitorija podaci → id predmeta u lib/discere/subject-registry.js. */
export const PREDMETI = Object.freeze({
  BIO: 'bio', KEM: 'kem', FIZ: 'fiz', INF: 'inf', POV: 'pov', GEO: 'geo', PSI: 'psi', PIG: 'pig', FIL: 'fil',
  LOG: 'log', LIU: 'lik', GLU: 'gla', ETI: 'eti', VJE: 'vje', GRK: 'grk',
  HRV: 'hrv', MAT: 'mat', ENG: 'eng', SOC: 'soc',
  LAT: 'lat', NJEM: 'nje', FRA: 'fra', TAL: 'tal', SPA: 'spn',
})
/** Ovi predmeti imaju vlastite simulatore: zapis se može provjeriti, ali se ne uvozi. */
const VLASTITI_SIMULATOR = new Set(['hrv', 'mat', 'eng', 'soc'])
const ROKOVI = { I: ['ljeto', '1. rok'], II: ['jesen', '2. rok'], zimski: ['zima', 'zimski rok'] }
const VRSTE = {
  izbor: 'mc', visestruki_izbor: 'multi', povezivanje: 'matching', redoslijed: 'ordering', dopuna: 'fill',
  tocno_netocno: 'true_false', kratki: 'short', produzeni: 'essay', esej: 'essay',
  skupina: 'passage_group', slusanje: 'audio_group',
}
const SKUPINE = new Set(['skupina', 'slusanje'])
const ZVUK = new Set(['.mp3', '.m4a', '.ogg'])
const SLIKE = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg'])

const POLJA_ISPITA = ['zapis', 'shema', 'ispit', 'predmet', 'razina', 'godina', 'rok', 'trajanjeMin', 'bodova', 'oznake', 'izvor', 'dijelovi', 'knjizicaFormula', 'verzija']
const POLJA_ZADATKA = ['zapis', 'oznaka', 'vrsta', 'pitanje', 'bodovi', 'tema', 'ishodi', 'stranica', 'kljucStranica', 'objasnjenje',
  'skupina', 'prilozi', 'polazniTekst', 'izvorTeksta', 'kod', 'tablica', 'tekstNakonPriloga', 'jezik', 'stanje', 'sporno']
const POLJA_VRSTE = {
  izbor: ['ponudeno', 'odgovor'], visestruki_izbor: ['ponudeno', 'odgovor', 'bodovanje'], povezivanje: ['lijevo', 'desno', 'odgovor'],
  redoslijed: ['stavke', 'odgovor'], dopuna: ['praznine', 'ponudaRijeci', 'odgovor'], tocno_netocno: ['tvrdnje', 'odgovor'],
  kratki: ['odgovor'], produzeni: ['kriteriji', 'uzorak', 'crtez', 'rezultat'], esej: ['kriteriji', 'uzorak', 'crtez'],
  skupina: [], slusanje: ['slusanje'],
}

const tekst = value => typeof value === 'string' && value.trim().length > 0
const popis = value => Array.isArray(value) && value.length > 0
const objekt = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const sha256 = data => createHash('sha256').update(data).digest('hex')

const kljucIspita = ispit => [ispit.godina, ROKOVI[ispit.rok][0], ispit.razina].filter(Boolean).join('_')

export class UvozError extends Error {
  constructor(greske) {
    super(`Uvoz je zaustavljen, pogrešaka: ${greske.length}\n${greske.map(greska => `  ${greska}`).join('\n')}`)
    this.greske = greske
  }
}

export function procitajZapise(sadrzaj) {
  const greske = []
  const zapisi = sadrzaj.split(/\r?\n/).flatMap((redak, index) => {
    if (!redak.trim()) return []
    try { return [JSON.parse(redak)] } catch { greske.push(`redak ${index + 1}: nije valjan JSON`); return [] }
  })
  if (greske.length) throw new UvozError(greske)
  return zapisi
}

function provjeriIspit(ispit, zadatci, greska) {
  for (const polje of Object.keys(ispit)) if (!POLJA_ISPITA.includes(polje)) greska('ispit', `nepoznato polje ${polje}`)
  if (ispit.shema !== 1) greska('ispit', 'podržana je shema 1')
  if (!PREDMETI[ispit.predmet]) greska('ispit', `nepoznat predmet ${ispit.predmet}`)
  if (!ROKOVI[ispit.rok]) greska('ispit', 'rok mora biti I, II ili zimski')
  if (![null, undefined, 'A', 'B'].includes(ispit.razina)) greska('ispit', 'razina mora biti A, B ili null')
  if (!Number.isInteger(ispit.godina)) greska('ispit', 'nedostaje godina')
  if (!(ispit.trajanjeMin > 0)) greska('ispit', 'nedostaje trajanjeMin')
  if (!(ispit.bodova > 0)) greska('ispit', 'nedostaje ukupan broj bodova')
  if (!tekst(ispit.verzija)) greska('ispit', 'nedostaje verzija')
  for (const polje of ['url', 'knjizica', 'knjizicaSha256', 'kljuc', 'kljucSha256', 'dohvaceno']) {
    if (!tekst(ispit.izvor?.[polje])) greska('ispit', `nedostaje izvor.${polje}`)
  }
  if (!popis(ispit.oznake)) return greska('ispit', 'nedostaje popis oznaka iz knjižice')

  // Popis oznaka dolazi iz knjižice, pa se zadatak ne može izgubiti neopaženo.
  const listovi = zadatci.filter(zadatak => !SKUPINE.has(zadatak.vrsta)).map(zadatak => zadatak.oznaka)
  for (const oznaka of ispit.oznake) if (!listovi.includes(oznaka)) greska(oznaka, 'zadatak iz knjižice nije u zapisu')
  for (const oznaka of listovi) if (!ispit.oznake.includes(oznaka)) greska(oznaka, 'zadatka nema na popisu oznaka')
  if (new Set(ispit.oznake).size !== ispit.oznake.length) greska('ispit', 'oznake se ponavljaju')
  const oznake = zadatci.map(zadatak => zadatak.oznaka)
  for (const oznaka of new Set(oznake.filter((entry, index) => oznake.indexOf(entry) !== index))) greska(oznaka, 'oznaka se ponavlja')
}

const brojcano = ({ tolerancija, jedinica }) => ({
  ...(tolerancija !== undefined ? { absoluteTolerance: String(tolerancija) } : {}),
  ...(jedinica ? { unit: { label: jedinica, aliases: [jedinica], required: false } } : {}),
})

/** Odgovor i ponuđeno u obliku kostura; svaka vrsta zadatka na jednom mjestu. */
function sadrzajVrste(zadatak, greska, slikaOpcije) {
  const { vrsta, odgovor } = zadatak
  const javi = poruka => { greska(zadatak.oznaka, poruka); return {} }
  const stavke = (value, naziv) => {
    if (!popis(value) || value.some(item => !tekst(item?.oznaka) || (!tekst(item.tekst) && !item.slika))) javi(`${naziv} mora imati oznaku i tekst svake stavke`)
    return (value || []).map(item => ({ id: item.oznaka, text: item.tekst ?? '', ...(item.slika ? { image: slikaOpcije(item.slika) } : {}) }))
  }
  if (!['produzeni', 'esej'].includes(vrsta) && (odgovor === undefined || odgovor === null || odgovor === '')) return javi('nedostaje odgovor')
  const answer = { source: 'official' }

  switch (vrsta) {
    case 'izbor': return { options: stavke(zadatak.ponudeno, 'ponudeno'), answer: { ...answer, kind: 'choice', correct: [odgovor] } }
    case 'visestruki_izbor':
      if (!['po odgovoru', 'sve ili ništa'].includes(zadatak.bodovanje)) return javi('bodovanje mora biti „po odgovoru” ili „sve ili ništa”')
      return { options: stavke(zadatak.ponudeno, 'ponudeno'), answer: { ...answer, kind: 'choice', correct: odgovor, ...(zadatak.bodovanje === 'po odgovoru' ? { scoring: 'per_choice' } : {}) } }
    case 'povezivanje':
      for (const { oznaka } of zadatak.lijevo ?? []) if (!odgovor[oznaka]) javi(`nedostaje odgovor za stavku ${oznaka}`)
      return { left: stavke(zadatak.lijevo, 'lijevo'), right: stavke(zadatak.desno, 'desno'), answer: { ...answer, kind: 'matching', pairs: odgovor } }
    case 'redoslijed': return { items: stavke(zadatak.stavke, 'stavke'), answer: { ...answer, kind: 'ordering', order: odgovor } }
    case 'tocno_netocno': return { statements: stavke(zadatak.tvrdnje, 'tvrdnje'), answer: { ...answer, kind: 'true_false', values: odgovor } }
    case 'dopuna': return {
      gaps: (zadatak.praznine || []).map(item => ({ id: item.oznaka, label: item.tekst || item.oznaka })),
      ...(zadatak.ponudaRijeci ? { wordBank: zadatak.ponudaRijeci } : {}),
      answer: { ...answer, kind: 'fill', accepted: odgovor },
    }
    case 'kratki': {
      if (!objekt(odgovor) || !popis(odgovor.prihvaca) || !odgovor.prihvaca.every(tekst)) return javi('nedostaje odgovor.prihvaca')
      const numeric = odgovor.tolerancija !== undefined || odgovor.jedinica !== undefined
      return { answer: { ...answer, kind: 'text', accepted: odgovor.prihvaca, ...(numeric ? { numeric: brojcano(odgovor) } : {}) } }
    }
    default: {
      if (!popis(zadatak.kriteriji) || zadatak.kriteriji.some(item => !tekst(item?.tekst) || !(item.bodovi >= 0))) return javi('nedostaju kriteriji s bodovima')
      const zbroj = zadatak.kriteriji.reduce((sum, item) => sum + item.bodovi, 0)
      if (Math.abs(zbroj - zadatak.bodovi) > 1e-9) javi(`kriteriji daju ${zbroj}, a zadatak nosi ${zadatak.bodovi} bodova`)
      return {
        ...(zadatak.rezultat ? { responseMode: 'calculation' } : zadatak.crtez ? { responseMode: 'drawing' } : {}),
        answer: { ...answer, ...(zadatak.rezultat ? { result: { accepted: zadatak.rezultat.prihvaca, numeric: brojcano(zadatak.rezultat) } } : {}), kind: 'rubric', rubric: zadatak.kriteriji.map((item, index) => ({ id: String(index + 1), text: item.tekst, points: item.bodovi })) },
      }
    }
  }
}

function skupiTekst(value, put = '') {
  if (typeof value === 'string') return [[put, value]]
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, item]) => ['src', 'code', 'sourceRef', 'source', 'id'].includes(key) ? [] : skupiTekst(item, put ? `${put}.${key}` : key))
}

/**
 * Pretvori zapise u ispit kostura. `procitajPrilog(datoteka)` vraća sadržaj ili null.
 * Baca UvozError s popisom svih pogrešaka; ne dira disk.
 */
export function sastaviIspit(zapisi, procitajPrilog) {
  const greske = []
  const greska = (oznaka, poruka) => { greske.push(`${oznaka}: ${poruka}`) }
  const ispiti = zapisi.filter(zapis => zapis?.zapis === 'ispit')
  const zadatci = zapisi.filter(zapis => zapis?.zapis === 'zadatak')
  if (ispiti.length !== 1 || !zadatci.length || ispiti.length + zadatci.length !== zapisi.length) {
    throw new UvozError(['datoteka mora imati jedan zapis "ispit" i zapise "zadatak"'])
  }
  const [ispit] = ispiti
  provjeriIspit(ispit, zadatci, greska)
  // Bez predmeta i roka nema ni ključa ispita; ostalo se prijavljuje zajedno sa zadacima.
  if (!PREDMETI[ispit.predmet] || !ROKOVI[ispit.rok]) throw new UvozError(greske)

  const subject = PREDMETI[ispit.predmet]
  const [season, rok] = ROKOVI[ispit.rok]
  const key = kljucIspita(ispit)
  const prilozi = new Map()

  function prilog(oznaka, item, nastavci) {
    const nastavak = path.extname(item?.datoteka ?? '').toLowerCase()
    if (!nastavci.has(nastavak)) { greska(oznaka, `nepodržan prilog ${item?.datoteka}`); return '' }
    const data = procitajPrilog(item.datoteka)
    if (!data) { greska(oznaka, `prilog ${item.datoteka} ne postoji`); return '' }
    if (nastavci === SLIKE && !tekst(item.alt)) greska(oznaka, 'slika nema opis')
    if (item.sha256 !== undefined && sha256(data) !== item.sha256) greska(oznaka, `sha256 priloga ${item.datoteka} ne odgovara`)
    // Naziv iz sadržaja: izvorni naziv bi mogao otkriti odgovor, a nova slika dobiva novu adresu.
    const naziv = `${sha256(data).slice(0, 16)}${nastavak}`
    prilozi.set(naziv, data)
    return `/sim/${subject}/${key}/${naziv}`
  }

  function slusanje({ oznaka, slusanje: snimka, jezik }) {
    if (!popis(snimka.prijepis)) greska(oznaka, 'snimka nema prijepis')
    return {
      title: snimka.naslov, language: jezik, synthetic: snimka.sintetska === true, durationSec: snimka.trajanjeSek, maxPlays: snimka.slusanja,
      transcript: (snimka.prijepis || []).map((dio, index) => ({ id: String(index + 1), text: dio })),
    }
  }

  function pretvori(zadatak) {
    const { oznaka, vrsta } = zadatak
    const type = VRSTE[vrsta]
    if (!type) { greska(oznaka, `nepoznata vrsta ${vrsta}`); return null }
    for (const polje of Object.keys(zadatak)) {
      if (![...POLJA_ZADATKA, ...POLJA_VRSTE[vrsta]].includes(polje)) greska(oznaka, `nepoznato polje ${polje}`)
    }
    if (zadatak.stanje !== 'potvrđeno') greska(oznaka, `stanje je „${zadatak.stanje ?? 'nije navedeno'}”, a uvozi se samo potvrđeno`)
    if (zadatak.sporno) greska(oznaka, `sporan zadatak čeka odluku (${zadatak.sporno})`)
    if (!tekst(zadatak.tema)) greska(oznaka, 'nedostaje tema')
    if (!Number.isInteger(zadatak.stranica)) greska(oznaka, 'nedostaje stranica knjižice')
    if (!SKUPINE.has(vrsta) && !Number.isInteger(zadatak.kljucStranica)) greska(oznaka, 'nedostaje stranica ključa')

    const stimulus = {
      ...(zadatak.polazniTekst ? { text: zadatak.polazniTekst } : {}),
      ...(zadatak.jezik && zadatak.polazniTekst ? { language: zadatak.jezik } : {}),
      ...(zadatak.izvorTeksta ? { source: { title: zadatak.izvorTeksta, citation: zadatak.izvorTeksta } } : {}),
      ...(zadatak.kod ? { code: { language: zadatak.kod.jezik, text: zadatak.kod.tekst } } : {}),
      ...(zadatak.tablica ? { table: { caption: zadatak.tablica.naslov, columns: zadatak.tablica.stupci, rows: zadatak.tablica.retci } } : {}),
      ...(zadatak.tekstNakonPriloga ? { afterText: zadatak.tekstNakonPriloga } : {}),
      ...(zadatak.slusanje ? { listening: slusanje(zadatak) } : {}),
    }
    const question = {
      id: oznaka, type, prompt: zadatak.pitanje, topic: zadatak.tema,
      ...(zadatak.jezik ? { language: zadatak.jezik } : {}),
      ...(zadatak.ishodi ? { catalogOutcomes: zadatak.ishodi } : {}),
      sourceRef: { task: oznaka, pdfPage: zadatak.stranica, ...(zadatak.kljucStranica ? { keyPdfPage: zadatak.kljucStranica } : {}) },
      assets: (zadatak.prilozi || []).map(item => {
        if (!tekst(item.nositelj)) greska(oznaka, `prilog ${item.datoteka} nema nositelja prava`)
        const zvuk = item.vrsta === 'snimka'
        return {
          type: zvuk ? 'audio' : 'image', src: prilog(oznaka, item, zvuk ? ZVUK : SLIKE), ...(zvuk ? {} : { alt: item.alt }),
          source: 'official', rights: { holder: item.nositelj, basis: 'službeni ispitni materijal' },
        }
      }),
      ...(Object.keys(stimulus).length ? { stimulus } : {}),
    }
    if (SKUPINE.has(vrsta)) {
      question.children = zadatci.filter(item => item.skupina === oznaka).map(pretvori).filter(Boolean)
      if (zadatak.bodovi !== undefined) greska(oznaka, 'skupina nema vlastite bodove')
      return question
    }
    if (!(zadatak.bodovi > 0)) greska(oznaka, 'nedostaju bodovi')
    Object.assign(question, { points: zadatak.bodovi }, sadrzajVrste(zadatak, greska, slika => ({ src: prilog(oznaka, slika, SLIKE), alt: slika.alt })))
    if (zadatak.objasnjenje) question.explanation = { text: zadatak.objasnjenje, source: 'maturiraj' }
    if (zadatak.uzorak) question.solution = Object.assign({ source: 'official', modelAnswer: zadatak.uzorak }, { steps: [] }, { why: [] }, { commonMistakes: [] })
    return question
  }

  for (const zadatak of zadatci) {
    if (zadatak.skupina && !zadatci.some(item => item.oznaka === zadatak.skupina && SKUPINE.has(item.vrsta))) greska(zadatak.oznaka, `skupina ${zadatak.skupina} ne postoji`)
  }
  const vrh = zadatci.filter(zadatak => !zadatak.skupina)
  const questions = vrh.map(pretvori).filter(Boolean)
  // Shema javlja mjesto kao questions[3].options, a uredniku treba oznaka zadatka.
  const mjesto = put => put.replace(/^questions\[(\d+)\](?:\.children\[(\d+)\])?/, (_, vrhIndex, dijete) => (dijete ? questions[vrhIndex].children[dijete] : questions[vrhIndex]).id)
  const listovi = questions.flatMap(question => question.children ? [{ ...question, children: undefined }, ...question.children] : [question])
  for (const question of listovi) {
    for (const [put, value] of skupiTekst(question)) for (const poruka of richTextErrors(value)) greska(question.id, `${put}: ${poruka}`)
  }

  const roditelj = oznaka => zadatci.find(zadatak => zadatak.oznaka === oznaka)?.skupina ?? oznaka
  const blocks = ispit.dijelovi?.map((dio, index) => ({
    id: String(index + 1), label: dio.naziv, minutes: dio.minuta, questionIds: [...new Set((dio.oznake || []).map(roditelj))],
  }))
  if (blocks) {
    if (blocks.flatMap(block => block.questionIds).join() !== questions.map(question => question.id).join()) greska('ispit', 'dijelovi moraju pokriti sve zadatke istim redoslijedom')
    if (blocks.reduce((sum, block) => sum + block.minutes, 0) !== ispit.trajanjeMin) greska('ispit', 'trajanje dijelova nije jednako trajanju ispita')
  }

  const formulaPages = (ispit.knjizicaFormula || []).map((item, index) => ({ src: prilog('knjižica formula', { alt: 'stranica', ...item }, SLIKE), alt: item.alt || `Knjižica formula, ${index + 1}. stranica` }))

  const naziv = ispit.razina ? `razina ${ispit.razina}, ${rok}` : rok
  const exam = {
    meta: {
      schemaVersion: 2, subject, key, year: ispit.godina, season, level: ispit.razina ?? null,
      label: `${naziv[0].toLocaleUpperCase('hr')}${naziv.slice(1)} ${ispit.godina}.`,
      durationSec: ispit.trajanjeMin * 60, questionCount: questions.length, maxPoints: ispit.bodova,
      ...(blocks ? { blocks } : {}),
      ...(formulaPages.length ? { formulaPages } : {}),
      source: { provider: 'NCVVO', examUrl: ispit.izvor.url, retrievedAt: ispit.izvor.dohvaceno },
      qa: { status: 'verified', notes: [] },
    },
    questions,
  }
  if (greske.length) throw new UvozError(greske)
  for (const problem of validateExam(exam).errors) greska(mjesto(problem.path || 'ispit'), problem.message)
  if (greske.length) throw new UvozError(greske)

  const javni = buildPublicExam(exam)
  const { secrets } = buildSecrets(questions)
  const javnaProvjera = validateExam({ meta: { ...exam.meta, ...javni.meta }, questions: javni.qs }, { public: true })
  for (const problem of javnaProvjera.errors) greska(mjesto(problem.path), problem.message)
  if (countSecretKeys(JSON.stringify(javni, (name, value) => (name === 'alt' ? undefined : value))) > 0) greska('javni dio', 'sadrži polje s rješenjem')
  for (const oznaka of ispit.oznake) if (!secrets[oznaka]?.answer) greska(oznaka, 'tajni dio nema odgovor')
  if (greske.length) throw new UvozError(greske)

  // Revizija prati samo javni dio: otisak tajnog dijela mogao bi poslužiti za provjeru pogađanja.
  javni.contentVersion = ispit.verzija
  javni.revision = `sha256:${sha256(serializeArtifact(javni))}`
  const stavka = {
    key, year: exam.meta.year, season, level: exam.meta.level, label: exam.meta.label, durationSec: exam.meta.durationSec,
    questionCount: questions.length, maxPoints: ispit.bodova, qaStatus: exam.meta.qa.status,
    revision: javni.revision, contentVersion: javni.contentVersion,
  }
  return { subject, key, javni, tajni: secrets, stavka, prilozi }
}

/** Tajni dio smije samo tamo gdje ga git ne može poslati u javni repozitorij. */
export function smijeTajno(datoteka) {
  let mapa = path.dirname(path.resolve(datoteka))
  while (!existsSync(mapa)) mapa = path.dirname(mapa)
  const git = (...args) => spawnSync('git', ['-C', mapa, ...args], { encoding: 'utf8' })
  const provjera = git('rev-parse', '--is-inside-work-tree')
  if (provjera.error) return false
  if (provjera.stdout.trim() !== 'true') return true
  if (git('check-ignore', '--quiet', path.resolve(datoteka)).status === 0) return true
  return /[/:]ispitna-baza(\.git)?$/.test(git('remote', 'get-url', 'origin').stdout.trim())
}

function zapisi(datoteka, data) {
  mkdirSync(path.dirname(datoteka), { recursive: true })
  writeFileSync(`${datoteka}.tmp`, data)
  renameSync(`${datoteka}.tmp`, datoteka)
}

export function zapisiIspit({ subject, key, javni, tajni, stavka, prilozi }, javno, tajno) {
  if (VLASTITI_SIMULATOR.has(subject)) throw new UvozError([`predmet ${subject} ima vlastiti simulator i ne uvozi se u zajednički kostur`])
  const tajnaDatoteka = path.join(tajno, subject, `${key}.json`)
  if (!smijeTajno(tajnaDatoteka)) {
    throw new UvozError([`${tajnaDatoteka} bi završio u repozitoriju koji nije ispitna-baza. Odaberi mapu izvan gita ili zanemarenu mapu.`])
  }
  zapisi(tajnaDatoteka, serializeArtifact(tajni))
  for (const [naziv, data] of prilozi) zapisi(path.join(javno, 'public', 'sim', subject, key, naziv), data)
  zapisi(path.join(javno, 'content', subject, 'exams', `${key}.json`), serializeArtifact(javni))
  osvjeziPopis(javno, subject, key, stavka)
}

/** Bez stavke se ispit skida s popisa, pa više nije dostupan učenicima. */
export function osvjeziPopis(javno, subject, key, stavka) {
  const datoteka = path.join(javno, 'content', 'discere', subject, 'index.json')
  if (!stavka && !existsSync(datoteka)) return
  const index = existsSync(datoteka) ? JSON.parse(readFileSync(datoteka, 'utf8')) : { subject, exams: [] }
  index.exams = [...index.exams.filter(entry => entry.key !== key), ...(stavka ? [stavka] : [])].sort((a, b) => b.key.localeCompare(a.key))
  index.count = index.exams.length
  zapisi(datoteka, serializeArtifact(index))
}

/** Najbliža mapa koja nosi oznaku predmeta, npr. …/FIZ ili …/HRV/A. */
function predmetIzPutanje(mapa) {
  return mapa.split(path.sep).reverse().map(dio => dio.replace(/-[AB]$/, '')).find(dio => PREDMETI[dio])
}

/** Iste praznine iz svih ispita zbrojene po vrsti, za pregled cijelog predmeta. */
export function sazetak(rezultati) {
  const zbroj = new Map()
  for (const { datoteka, greske = [] } of rezultati) {
    for (const greska of greske) {
      const vrsta = greska.replace(/^[^:]+: /, greska.startsWith('ispit:') ? 'ispit: ' : 'zadatak: ').replace(/„.*”/s, '„…”')
      const stavka = zbroj.get(vrsta) ?? { broj: 0, ispiti: new Set() }
      stavka.broj += 1
      stavka.ispiti.add(datoteka)
      zbroj.set(vrsta, stavka)
    }
  }
  return [...zbroj].map(([vrsta, { broj, ispiti }]) => ({ vrsta, broj, ispita: ispiti.size })).sort((a, b) => b.broj - a.broj)
}

/** Uvezi jedan ispit ili sve rokove iz mape predmeta. Neispravan ispit ne zaustavlja ostale. */
export function uvezi(put, { javno, tajno, samoProvjera = false }) {
  // Mapa predmeta ili cijela baza, sa svim podmapama po razini.
  const datoteke = !statSync(put).isDirectory() ? [put]
    : readdirSync(put, { recursive: true }).filter(naziv => naziv.endsWith('.jsonl')).sort().map(naziv => path.join(put, naziv))
  if (!datoteke.length) throw new Error(`U mapi ${put} nema nijedne datoteke .jsonl`)
  return datoteke.map(datoteka => {
    const mapa = path.dirname(path.resolve(datoteka))
    let zapisiDatoteke = []
    try {
      zapisiDatoteke = procitajZapise(readFileSync(datoteka, 'utf8'))
      if (jeZapisBaze(zapisiDatoteke)) zapisiDatoteke = izBaze(zapisiDatoteke, { predmet: predmetIzPutanje(mapa) })
      const ispit = sastaviIspit(zapisiDatoteke, naziv => {
        const prilog = path.resolve(mapa, naziv)
        return prilog.startsWith(mapa + path.sep) && existsSync(prilog) ? readFileSync(prilog) : null
      })
      if (!samoProvjera) zapisiIspit(ispit, javno, tajno)
      return { datoteka, ispit }
    } catch (error) {
      if (!(error instanceof UvozError)) throw error
      const ispit = zapisiDatoteke.find(zapis => zapis?.zapis === 'ispit')
      if (!samoProvjera && PREDMETI[ispit?.predmet] && ROKOVI[ispit.rok]) osvjeziPopis(javno, PREDMETI[ispit.predmet], kljucIspita(ispit), null)
      return { datoteka, greske: error.greske }
    }
  })
}

function main(args) {
  const opcija = naziv => args.includes(naziv) ? args[args.indexOf(naziv) + 1] : null
  const samoProvjera = args.includes('--provjeri')
  const javno = opcija('--javno')
  const tajno = opcija('--tajno')
  if (!args[0] || args[0].startsWith('--') || (!samoProvjera && (!javno || !tajno))) {
    throw new Error('Uporaba: node scripts/qa/uvezi-ispit.mjs <ispit.jsonl | mapa predmeta> (--provjeri [--sazetak] | --javno <mapa> --tajno <mapa>)')
  }
  const rezultati = uvezi(args[0], { javno, tajno, samoProvjera })
  if (args.includes('--sazetak')) {
    for (const { vrsta, broj, ispita } of sazetak(rezultati)) console.log(`${String(broj).padStart(6)}  u ${ispita} ispita  ${vrsta}`)
  } else for (const { datoteka, ispit, greske } of rezultati) {
    if (ispit) console.log(`U redu  ${ispit.subject}/${ispit.key}: ${ispit.stavka.questionCount} zadataka, ${ispit.stavka.maxPoints} bodova, ${ispit.prilozi.size} priloga`)
    else console.error(`Nije objavljen  ${path.basename(datoteka)}, nedostaje ${greske.length}:\n${greske.map(greska => `  ${greska}`).join('\n')}`)
  }
  const prosli = rezultati.filter(rezultat => rezultat.ispit).length
  console.log(`${samoProvjera ? 'Provjereno' : 'Uvezeno'} ${prosli} od ${rezultati.length}.`)
  if (prosli < rezultati.length) process.exitCode = 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)) } catch (error) { console.error(error.message); process.exitCode = 1 }
}
