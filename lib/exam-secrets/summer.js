import 'server-only'
import { createHash } from 'node:crypto'
import english from '@/lib/data/engleski-simulator/exams-index.json'
import sociology from '@/lib/data/soc/exams-index.json'
import croatian from '@/app/discere/hrvatski/simulator/data/simulatorIndex.json'
import math from '@/content/simulator/mat/index.json'

// Gost ne stvara korisnički zapis. Kvote su ograničene po instanci i adresi.
// Ocjena je rijetka: ukupan rezultat više sličnih predaja otkrio bi pojedini zadatak.
export const LIMITS = { exam: { count: 24, windowMs: 60_000 }, grade: { count: 10, windowMs: 3_600_000 } }
const hits = new Map()
export function limited(request, action, now = Date.now()) {
  const ip = request.headers.get('x-vercel-forwarded-for') || request.headers.get('x-real-ip') || 'local'
  const id = action + createHash('sha256').update(ip).digest('hex')
  const bucket = hits.get(id)
  if (bucket && now < bucket.until) return ++bucket.count > LIMITS[action].count
  if (hits.size >= 10000) {
    for (const [key, value] of hits) if (now >= value.until) hits.delete(key)
    if (hits.size >= 10000) return true
  }
  hits.set(id, { count: 1, until: now + LIMITS[action].windowMs })
  return false
}

export function latestSummer(rows) {
  return rows.filter(row => row.verified === true && row.season === 'ljeto' &&
    (!row.level || row.level === 'A') && Number.isInteger(row.year))
    .sort((a,b) => b.year - a.year)[0]?.key ?? null
}

async function verifiedMath(row) {
  if (!/^\d{4}_ljeto_A$/.test(row.key)) return false
  try {
    const audit = await import(`@/content/simulator/mat/audit/${row.key}.json`)
    return audit.default.auditStatus === 'verified-full'
  } catch { return false }
}

export const subjects = { hrv:'Hrvatski jezik', mat:'Matematika', eng:'Engleski jezik', soc:'Sociologija' }

export async function catalog(subject) {
  let index
  switch (subject) {
    case 'hrv': index = Object.values(croatian.EXAMS); break
    case 'mat': index = math.exams; break
    case 'eng': index = english; break
    case 'soc': index = sociology; break
    default: return []
  }
  return Promise.all(index.map(async row => {
    const { key, season, year, razina } = row
    const level = row.jedinstven ? null : razina === 'visa' ? 'A' : razina === 'osnovna' ? 'B' : razina
    // Objavljeni indeksi eng i soc nastaju provjerom i razdvajanjem podataka.
    const published = subject === 'mat' ? await verifiedMath(row) :
      subject === 'hrv' ? row.pravi === true : row.qCount > 0
    const verified = published && row.verified !== false && (!row.status || row.status === 'verified')
    return { key, year, season, level, verified }
  }))
}
