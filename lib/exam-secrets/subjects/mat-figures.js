import 'server-only'
// Dorada slika matematike prije slanja (ADR-001). Izvor je u drugom modulu, a dio slika
// uz zadatak nije u obliku iz službene knjižice. Ovdje se po zadatku određuje javna inačica;
// izvorna slika ide u rješenje.
import { createHash } from 'node:crypto'

/** Slika prikazuje ono što učenik treba nacrtati ili je službeni zadatak nema: pripada rješenju. */
export const SOLUTION_FIGURES = new Set([
  '2012_zima_B__24.1', '2012_zima_B__24.2', '2015_jesen_A__24.1', '2015_jesen_A__28.3', '2015_ljeto_B__27.3',
  '2016_jesen_A__20.2', '2016_jesen_A__28.3', '2016_ljeto_B__23.1', '2017_jesen_A__21.2', '2017_jesen_A__27.2',
  '2017_jesen_B__23.2', '2017_jesen_B__24.2', '2017_ljeto_A__19.2', '2017_ljeto_A__21.2', '2017_ljeto_B__23.1',
  '2017_ljeto_B__24.2', '2018_ljeto_A__22.2', '2018_ljeto_A__26.2', '2020_jesen_B__23.1', '2022_ljeto_A__33.2',
])

/**
 * Slike s petljom koja ne završava: iscrtavanje bi zaustavilo poslužitelj, pa se ne pokreću.
 * Unos se briše kad se izvor ispravi, kao i u ostalim popisima.
 */
export const UNRENDERABLE_FIGURES = new Set(['2017_ljeto_B__28.1', '2017_ljeto_B__28.2', '2017_ljeto_B__28.3'])

/** Slika se razlikuje od službene toliko da vodi na drugi odgovor. */
export const MISMATCHED_FIGURES = new Set([
  '2013_ljeto_A__22.2', '2016_jesen_B__24.2', '2017_ljeto_A__27.2', '2017_jesen_B__23.1',
])

const DARK = 'var(--text)'
const BLUE = 'var(--blue)'
const paint = (indexes, attributes) => Object.fromEntries(indexes.map((index) => [index, attributes]))

const HISTOGRAM = {
  source: 'a0e65bc2cbf79f73',
  drop: [35, 36, 37, 38, 39, 40, 41, 42, 43, 44],
  set: { 30: { fill: BLUE, stroke: '#2e6cad' } },
}

/**
 * Javne inačice. `source` je otisak izvorne slike, a brojevi su redni brojevi njezinih
 * elemenata: `drop` ih uklanja, `set` im mijenja svojstva. Kad se izvor promijeni,
 * otisak ne odgovara, slika se ne šalje, a test pada dok se pravilo ne pregleda.
 */
export const NEUTRAL_FIGURES = {
  '2010_jesen_A__9': { source: '96b1430048d5ce38', drop: [13, 14] },
  '2011_jesen_B__16': { source: '1c227355302be645', set: { 90: { stroke: BLUE }, 91: { fill: DARK } } },
  '2011_zima_B__27.1': HISTOGRAM,
  '2011_zima_B__27.2': HISTOGRAM,
  '2011_zima_B__27.3': HISTOGRAM,
  '2013_ljeto_A__10': {
    source: 'ff1eb6a686851cd7',
    drop: [19],
    set: {
      ...paint([20], { fill: DARK, 'font-weight': 'normal' }),
      ...paint([17], { fill: BLUE, 'font-weight': 'normal' }),
      ...paint([22], { fill: '#e8c547', 'font-weight': 'normal' }),
    },
  },
  '2013_ljeto_A__14': { source: '9bf401bafe3472c4', drop: [28] },
  '2014_jesen_A__14': { source: '7d9f699a33924845', drop: [10] },
  '2015_jesen_A__24.2': { source: 'ed8e39d7bf5783d1', drop: [38, 39, 40] },
  '2015_ljeto_B__12': {
    source: '04e2eb69b8d43f1b',
    drop: [19],
    set: {
      ...paint([8, 9], { stroke: DARK, 'stroke-width': '1.2', 'stroke-dasharray': '3,3' }),
      ...paint([15, 17], { fill: DARK, r: '3' }),
      ...paint([16, 18], { fill: DARK, 'font-size': '13' }),
      16: { fill: DARK, 'font-weight': 'normal' },
    },
  },
  '2020_jesen_A__11': { source: 'ab1fdede41f6d689', drop: [27] },
  '2020_jesen_B__12': { source: '80b2568fa28ba204', drop: [30, 31] },
  '2020_jesen_B__20.1': { source: '570e11268fe53b0b', drop: [14, 18] },
  '2020_ljeto_B__7': { source: '23f3ec8f8557923d', drop: [0], set: { 6: { fill: 'var(--muted)', text: 'A.' } } },
  '2020_ljeto_B__15': {
    source: 'bf14ba2f6ddc3ff4',
    drop: [39, 41, 43, 45],
    set: paint([38, 40, 42, 44], { fill: BLUE, r: '3.5' }),
  },
  '2020_ljeto_B__17': { source: 'e7e382a19eef3ff1', drop: [30, 31, 32, 33, 34] },
  '2020_ljeto_B__28.3': { source: 'd71d0bf117a53bb8', drop: [11] },
}

/** Otisak slike. Decimale se zaokružuju da ne ovisi o verziji Nodea. */
export function fingerprint(svg) {
  const rounded = svg.replace(/-?\d+\.\d+/g, (number) => Number(number).toFixed(2))
  return createHash('sha256').update(rounded).digest('hex').slice(0, 16)
}

const ELEMENT = /<(line|rect|text|path|circle|polygon|polyline|ellipse)\b[^>]*>(?:[^<]|<\/?tspan[^>]*>)*<\/\1>/g

function restyle(element, { text, ...attributes }) {
  let out = element
  for (const [name, value] of Object.entries(attributes)) {
    const pattern = new RegExp(`(\\s${name}=")[^"]*(")`)
    if (!pattern.test(out)) throw new Error(`nema svojstva ${name}`)
    out = out.replace(pattern, `$1${value}$2`)
  }
  return text === undefined ? out : out.replace(/>[^<]*</, `>${text}<`)
}

/** Javna inačica slike, ili null kad pravilo više ne odgovara izvoru. */
export function neutralFigure(name, svg) {
  const rule = NEUTRAL_FIGURES[name]
  if (!rule) return svg
  if (fingerprint(svg) !== rule.source) return null
  let index = -1
  return svg.replace(ELEMENT, (element) => {
    index += 1
    if (rule.drop?.includes(index)) return ''
    return rule.set?.[index] ? restyle(element, rule.set[index]) : element
  })
}
