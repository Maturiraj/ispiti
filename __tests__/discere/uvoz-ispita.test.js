import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { validateExam } from '../../lib/discere/exam-schema.js'
import { joinCalculation, matchesResult } from '../../lib/discere/calculation-answer.js'
import { scoreQuestion } from '../../lib/discere/scoring.js'
import { izBaze } from '../../scripts/qa/zapis-baze.mjs'
import { sastaviIspit, uvezi, UvozError } from '../../scripts/qa/uvezi-ispit.mjs'

// Izmišljen ispit: pokriva sve vrste zadataka i ne sadrži nijedan službeni zadatak.
const slika = Buffer.from('slika')
const zvuk = Buffer.from('zvuk')
const sha = data => createHash('sha256').update(data).digest('hex')
const datoteke = { 'p/karta-odgovor.png': slika, 'p/snimka.mp3': zvuk }
const citaj = naziv => datoteke[naziv] ?? null
const zadatak = (oznaka, vrsta, polja) => ({
  zapis: 'zadatak', oznaka, vrsta, pitanje: `Izmišljeno pitanje ${oznaka}?`, bodovi: 1, tema: 'Uzorak', stranica: 4, kljucStranica: 1, stanje: 'potvrđeno', ...polja,
})
const dvije = [{ oznaka: '1', tekst: 'prvo' }, { oznaka: '2', tekst: 'drugo' }]

function uzorak() {
  const zadatci = [
    zadatak('1', 'izbor', { ponudeno: [{ oznaka: 'A', tekst: '$\\frac{1}{2}$' }, { oznaka: 'B', slika: { datoteka: 'p/karta-odgovor.png', sha256: sha(slika), alt: 'Izmišljena slika' } }], odgovor: 'B', objasnjenje: 'TAJNO-objašnjenje' }),
    zadatak('2', 'visestruki_izbor', { bodovi: 2, ponudeno: [{ oznaka: 'A', tekst: 'a' }, { oznaka: 'B', tekst: 'b' }, { oznaka: 'C', tekst: 'c' }], odgovor: ['A', 'C'], bodovanje: 'po odgovoru' }),
    zadatak('3', 'povezivanje', { bodovi: 2, lijevo: dvije, desno: [{ oznaka: 'A', tekst: 'x' }, { oznaka: 'B', tekst: 'y' }], odgovor: { 1: 'B', 2: 'A' } }),
    zadatak('4', 'redoslijed', { stavke: dvije, odgovor: ['2', '1'] }),
    zadatak('5', 'dopuna', { praznine: dvije, ponudaRijeci: ['kiša', 'snijeg'], odgovor: { 1: ['kiša'], 2: ['snijeg'] } }),
    zadatak('6', 'tocno_netocno', { tvrdnje: dvije, odgovor: { 1: true, 2: false } }),
    zadatak('7', 'kratki', { odgovor: { prihvaca: ['1,5'], tolerancija: '0,1', jedinica: 'm/s' }, prilozi: [{ vrsta: 'karta', datoteka: 'p/karta-odgovor.png', sha256: sha(slika), alt: 'Izmišljena karta', nositelj: 'Uzorak' }] }),
    zadatak('8', 'produzeni', { bodovi: 3, kriteriji: [{ tekst: 'TAJNO-kriterij', bodovi: 1 }, { tekst: '$v=\\frac{s}{t}$', bodovi: 2 }], rezultat: { prihvaca: ['1,8e8'], tolerancija: '5e6', jedinica: 'm/s' } }),
    { ...zadatak('S', 'slusanje', { jezik: 'hr', prilozi: [{ vrsta: 'snimka', datoteka: 'p/snimka.mp3', sha256: sha(zvuk), nositelj: 'Uzorak' }], slusanje: { naslov: 'Snimka', trajanjeSek: 30, slusanja: 2, prijepis: ['TAJNO-prijepis'] } }), bodovi: undefined, kljucStranica: undefined },
    zadatak('9', 'esej', { skupina: 'S', bodovi: 5, kriteriji: [{ tekst: 'Sadržaj', bodovi: 5 }], uzorak: 'TAJNO-uzorak' }),
  ].map(zapis => JSON.parse(JSON.stringify(zapis)))
  return [{
    zapis: 'ispit', shema: 1, ispit: 'KEM-2026-II', predmet: 'KEM', razina: null, godina: 2026, rok: 'II', trajanjeMin: 60, bodova: 17,
    oznake: ['1', '2', '3', '4', '5', '6', '7', '8', '9'], verzija: '1',
    dijelovi: [{ naziv: 'Prvi dio', minuta: 40, oznake: ['1', '2', '3', '4', '5', '6', '7', '8'] }, { naziv: 'Slušanje', minuta: 20, oznake: ['9'] }],
    izvor: { url: 'https://primjer.hr/ispit.zip', knjizica: 'k.pdf', knjizicaSha256: 'x', kljuc: 'r.pdf', kljucSha256: 'y', dohvaceno: '2026-12-26' },
  }, ...zadatci]
}

function greske(promijeni) {
  const zapisi = uzorak()
  promijeni(zapisi, oznaka => zapisi.find(zapis => zapis.oznaka === oznaka))
  try { sastaviIspit(zapisi, citaj) } catch (error) { if (error instanceof UvozError) return error.greske.join('\n'); throw error }
  return ''
}

describe('uvoz ispita iz ispitne baze', () => {
  it('razdvaja sve vrste zadataka na javni i tajni dio', () => {
    const { subject, key, javni, tajni, stavka } = sastaviIspit(uzorak(), citaj)
    expect([subject, key]).toEqual(['kem', '2026_jesen'])
    expect(javni.qs.map(question => question.type)).toEqual(['mc', 'multi', 'matching', 'ordering', 'fill', 'true_false', 'short', 'essay', 'audio_group'])
    expect(JSON.stringify(javni)).not.toMatch(/TAJNO|karta-odgovor/)
    expect(Object.keys(tajni).sort()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', 'S'])
    expect(javni.meta.blocks.map(block => block.questionIds)).toEqual([['1', '2', '3', '4', '5', '6', '7', '8'], ['S']])
    expect(stavka).toMatchObject({ maxPoints: 17, questionCount: 9, qaStatus: 'verified', revision: javni.revision })
  })

  it('daje tajni dio kojim poslužitelj može ocijeniti ispit', () => {
    const { javni, tajni } = sastaviIspit(uzorak(), citaj)
    const ocijeni = (index, odgovor) => scoreQuestion({ ...javni.qs[index], ...tajni[javni.qs[index].id] }, odgovor).earned
    expect(ocijeni(0, 'B')).toBe(1)
    expect([['A', 'C'], ['A', 'B'], ['B'], ['A', 'B', 'C'], undefined].map(odgovor => ocijeni(1, odgovor))).toEqual([2, 1, 0, 0, 0])
    expect(ocijeni(2, { 1: 'B', 2: 'B' })).toBe(1)
    expect(ocijeni(4, { 1: 'kiša', 2: 'snijeg' })).toBe(1)
    expect(ocijeni(6, '1,55 m/s')).toBe(1)
    expect(ocijeni(6, '2 m/s')).toBe(0)
    const racun = rezultat => matchesResult(joinCalculation({ work: 'v = s/t', result: rezultat }), tajni[8].answer)
    expect(['1,8·10^8 m/s', '1.8 x 10⁸', '180000000', '1,8', ''].map(racun)).toEqual([true, true, true, false, null])
  })

  it.each([
    ['zadatak iz knjižice', z => z.splice(3, 1), /3: zadatak iz knjižice nije u zapisu/],
    ['odgovor', (_, daj) => { delete daj('1').odgovor }, /1: nedostaje odgovor/],
    ['pravilo bodovanja', (_, daj) => { delete daj('2').bodovanje }, /2: bodovanje mora biti/],
    ['odgovor za jednu prazninu', (_, daj) => { delete daj('5').odgovor[2] }, /5\.answer\.accepted\.2/],
    ['bod', (_, daj) => { delete daj('4').bodovi }, /4: nedostaju bodovi/],
    ['zbroj kriterija', (_, daj) => { daj('8').kriteriji.pop() }, /8: kriteriji daju 1, a zadatak nosi 3/],
    ['zbroj ispita', z => { z[0].bodova = 18 }, /navodi 18, a zbroj zadataka je 17/],
    ['potvrdu', (_, daj) => { daj('6').stanje = 'prijedlog' }, /6: stanje je „prijedlog”/],
    ['valjan brojčani rezultat', (_, daj) => { daj('8').rezultat.prihvaca = ['oko osam'] }, /8\.answer\.result/],
    ['odluku o spornom ključu', (_, daj) => { daj('6').sporno = 'dva odgovora' }, /6: sporan zadatak/],
    ['sliku', (_, daj) => { daj('7').prilozi[0].datoteka = 'p/nema.png' }, /7: prilog p\/nema\.png ne postoji/],
    ['ispravan otisak slike', (_, daj) => { daj('7').prilozi[0].sha256 = 'z' }, /7: sha256/],
    ['opis slike', (_, daj) => { delete daj('7').prilozi[0].alt }, /7: slika nema opis/],
    ['ispravnu formulu', (_, daj) => { daj('1').ponudeno[0].tekst = '$\\frac{1}$' }, /1: options\.0\.text/],
    ['poznato polje', (_, daj) => { daj('1').rjesenje = 'B' }, /1: nepoznato polje rjesenje/],
    ['trajanje dijelova', z => { z[0].dijelovi[0].minuta = 30 }, /trajanje dijelova/],
  ])('staje kad nedostaje: %s', (_naziv, promijeni, poruka) => {
    expect(greske(promijeni)).toMatch(poruka)
  })

  describe('zapis na disk', () => {
    let mapa
    beforeEach(() => { mapa = mkdtempSync(path.join(tmpdir(), 'uvoz-')) })
    afterEach(() => rmSync(mapa, { recursive: true, force: true }))
    const bezPriloga = () => {
      const zapisi = uzorak().filter(zapis => zapis.zapis === 'ispit' || ['2', '3'].includes(zapis.oznaka))
      Object.assign(zapisi[0], { bodova: 4, oznake: ['2', '3'] })
      delete zapisi[0].dijelovi
      return zapisi
    }
    const spremi = (naziv, zapisi) => writeFileSync(path.join(mapa, naziv), zapisi.map(zapis => JSON.stringify(zapis)).join('\n'))

    it('uvozi cijeli predmet, a nepotvrđen rok skida s popisa', () => {
      const mete = { javno: path.join(mapa, 'javno'), tajno: path.join(mapa, 'tajno') }
      spremi('KEM-2026-II.jsonl', bezPriloga())
      const prvi = bezPriloga()
      prvi[0].rok = 'I'
      spremi('KEM-2026-I.jsonl', prvi)
      expect(uvezi(mapa, mete).filter(rezultat => rezultat.ispit)).toHaveLength(2)
      const popis = () => JSON.parse(readFileSync(path.join(mete.javno, 'content/discere/kem/index.json'), 'utf8')).exams.map(exam => exam.key)
      expect(popis()).toEqual(['2026_ljeto', '2026_jesen'])
      expect(existsSync(path.join(mete.tajno, 'kem/2026_jesen.json'))).toBe(true)

      prvi[1].stanje = 'prijedlog'
      spremi('KEM-2026-I.jsonl', prvi)
      expect(uvezi(mapa, mete).find(rezultat => rezultat.greske).greske.join()).toContain('samo potvrđeno')
      expect(popis()).toEqual(['2026_jesen'])
    })

    it('ne zapisuje tajni dio u repozitorij koji nije ispitna-baza', () => {
      spawnSync('git', ['init', '-q', mapa])
      spremi('KEM-2026-II.jsonl', bezPriloga())
      const mete = { javno: path.join(mapa, 'javno'), tajno: path.join(mapa, 'tajno') }
      expect(uvezi(mapa, mete)[0].greske.join()).toContain('nije ispitna-baza')
      expect(existsSync(mete.tajno)).toBe(false)
    })
  })

  describe('zapis ispitne baze', () => {
    const cestica = (broj, vrsta, polja) => ({
      id: `2099-IA-${broj}`, ispit: '2099-IA', broj, vrsta, pitanje: `Izmišljeno ${broj}?`, bodovi: 1, stanje: 'potvrđeno', tema: 'Uzorak',
      izvor: { stranica: 3, kljuc_stranica: 1, url: 'https://primjer.hr', datoteka: 'k.pdf', knjizica_sha: 'x', kljuc_sha: 'y', paket: 'p' }, ...polja,
    })
    const baza = () => [
      { id: '2099-IA', vrsta: 'ispit', predmet: 'NJEM', trajanje_min: 30, bodova: 5, oznake: ['1', '2.1', '2.2', '3', '4', '5'] },
      { id: '2099-IA-T1', vrsta: 'polazni tekst', tekst: 'Izmišljen tekst.' },
      cestica('1', 'Izbor', { ponudeno: { A: 'a', B: 'b' }, odgovor: 'B', polazni_tekst: '2099-IA-T1' }),
      cestica('2.1', 'Povezivanje', { stavka: 'prvo', ponudeno: { A: 'x', B: 'y' }, odgovor: 'B', polazni_tekst: '2099-IA-T1' }),
      cestica('2.2', 'Povezivanje', { stavka: 'drugo', ponudeno: { A: 'x', B: 'y' }, odgovor: 'A', polazni_tekst: '2099-IA-T1' }),
      cestica('3', 'Kratki odgovor', { odgovor: ['kiša', 'oborine'] }),
      cestica('4', 'Dopunjavanje', { ponudeno: { A: 'a', B: 'b' }, odgovor: 'A' }),
      { ...cestica('5', 'Izuzeto', {}), bodovi: 0 },
    ]

    it('spaja stavke povezivanja i polazni tekst u zadatke kostura', () => {
      const { subject, key, javni, tajni } = sastaviIspit(izBaze(baza(), { predmet: 'NJEM' }), citaj)
      expect([subject, key]).toEqual(['nje', '2099_ljeto_A'])
      expect(javni.qs.map(question => [question.id, question.type])).toEqual([['T1', 'passage_group'], ['3', 'short'], ['4', 'mc']])
      expect(javni.qs[0]).toMatchObject({ stimulus: { text: 'Izmišljen tekst.' }, children: [{ id: '1' }, { id: '2', type: 'matching', points: 2 }] })
      expect(tajni[2].answer.pairs).toEqual({ 2.1: 'B', 2.2: 'A' })
    })

    it.each([
      ['izgubljenu stavku povezivanja', z => z.splice(4, 1), /2\.2: zadatak iz knjižice nije u zapisu/],
      ['stavku bez odgovora', z => { z[4].odgovor = '' }, /2: nedostaje odgovor za stavku 2\.2/],
      ['nepotvrđenu stavku', z => { z[4].stanje = 'prijedlog' }, /2: stanje je „prijedlog”/],
      ['zaglavlje', z => z.shift(), /ispit: nedostaje popis oznaka/],
      ['dvostruku oznaku', z => { z[2].odgovor = 'A|B' }, /1: sporan zadatak/],
    ])('prijavljuje %s', (_naziv, promijeni, poruka) => {
      const zapisi = baza()
      promijeni(zapisi)
      expect(() => sastaviIspit(izBaze(zapisi, { predmet: 'NJEM' }), citaj)).toThrow(poruka)
    })
  })

  it('javni dio prolazi javnu shemu', () => {
    const { javni } = sastaviIspit(uzorak(), citaj)
    const meta = { ...javni.meta, schemaVersion: 2, source: { provider: 'x', examUrl: 'x', retrievedAt: 'x' }, qa: { status: 'verified', notes: [] } }
    expect(validateExam({ meta, questions: javni.qs }, { public: true }).errors).toEqual([])
  })
})
