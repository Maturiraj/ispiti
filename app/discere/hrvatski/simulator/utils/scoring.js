// Ocjena testa iz hrvatskog. Isti izračun koriste poslužitelj (lib/exam-secrets/subjects/hrv.js)
// i lokalne vježbe složene od više ispita, pa se rezultat ne može razići.
import { chk } from './qcore.js';

/** Bodovna skala prema ispitnim katalozima NCVVO-a. */
export function getIspitInfo(year, mcPitanja) {
  const y = year || 0;
  if (y >= 2023) return { mcBod: 62, esejBod: 30, sazBod: 18, ukupno: 110, mcPitanja };
  if (y >= 2017) return { mcBod: 80, esejBod: 60, ukupno: 140, mcPitanja };
  if (y >= 2010) return { mcBod: 72, esejBod: 50, ukupno: 122, mcPitanja };
  return { mcBod: 60, esejBod: 40, ukupno: 100, mcPitanja };
}

/** Ocjenske granice (aproksimacija, mijenjaju se po roku). */
export function getOcjena(pct) {
  if (pct >= 90) return 5;
  if (pct >= 75) return 4;
  if (pct >= 60) return 3;
  if (pct >= 50) return 2;
  return 1;
}

export function calcXpGain(pct, total) {
  return Math.round((pct / 100) * total * 2 + (pct >= 70 ? 20 : 0));
}

/**
 * U ocjenu ulaze samo zadaci s jednim odgovorom (`mc`). Povezivanje (`mat`) dobiva
 * točno ili netočno, ali ne mijenja postotak.
 *
 * @param {Array} qs zadaci s rješenjima
 * @param {object} answers qid → odgovor
 * @param {number} [year] godina ispita, za bodove
 */
export function scoreExam(qs, answers, year) {
  const scores = {};
  const topicBreakdown = {};
  let cor = 0;
  let total = 0;
  for (const q of qs || []) {
    if (q.type !== 'mc' && q.type !== 'mat') { scores[q.id] = null; continue; }
    const ok = chk(q, answers?.[q.id]) === true;
    scores[q.id] = ok;
    if (q.type !== 'mc') continue;
    total += 1;
    if (ok) cor += 1;
    const topic = q.topic || 'ostalo';
    if (!topicBreakdown[topic]) topicBreakdown[topic] = { correct: 0, total: 0 };
    topicBreakdown[topic].total += 1;
    if (ok) topicBreakdown[topic].correct += 1;
  }
  const pct = total > 0 ? Math.round(cor / total * 100) : 0;
  const bodovi = Math.round(cor / Math.max(total, 1) * getIspitInfo(year, total).mcBod);
  return { scores, cor, total, pct, grade: getOcjena(pct), bodovi, xpGain: calcXpGain(pct, total), topicBreakdown };
}
