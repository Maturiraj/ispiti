// Ocjena testa iz hrvatskog. Isti izračun koriste poslužitelj (lib/exam-secrets/subjects/hrv.js)
// i lokalne vježbe složene od više ispita, pa se rezultat ne može razići.
import { chk } from './qcore.js';
import { blockFor, isConfirmed, structureFor, OPCE_GRANICE } from '../data/rokovi.js';

/**
 * Najveći broj bodova testa. Dok službeni zbroj roka nije potvrđen, i u vježbi bez roka,
 * svaka čestica nosi jedan bod.
 */
export function getMaxBodovi(examKey, cestica) {
  return isConfirmed(examKey, 'test.points') ? blockFor(examKey, 'test').points : cestica;
}

export function getBodovi(examKey, correct, total) {
  return Math.round(correct / Math.max(total, 1) * getMaxBodovi(examKey, total));
}

/** Ocjena prema donjim granicama za 2, 3, 4 i 5. */
export function getOcjena(pct, granice = OPCE_GRANICE) {
  return 1 + granice.filter(min => pct >= min).length;
}

export function calcXpGain(pct, total) {
  return Math.round((pct / 100) * total * 2 + (pct >= 70 ? 20 : 0));
}

const own = (map, key) => (map && typeof map === 'object' && Object.hasOwn(map, key) ? map[key] : undefined);

/** Čestice zadatka: povezivanje ih ima koliko i parova, ostali zadaci jednu. */
function scoreParts(q, answer) {
  if (q.type === 'mat' && q.sol?.pairs?.length) {
    return { correct: q.sol.pairs.filter(p => own(answer, p.l) === p.r).length, total: q.sol.pairs.length };
  }
  if (q.type === 'mc' && q.sol?.cl) return { correct: chk(q, answer) === true ? 1 : 0, total: 1 };
  return null;
}

/**
 * Boduje se svaka čestica: jedan izbor ili jedan par u povezivanju. Zadatak bez
 * ključa ne ulazi ni u bodove ni u najveći zbroj.
 *
 * @param {Array} qs zadaci s rješenjima
 * @param {object} answers qid → odgovor
 * @param {string} [examKey] rok, za bodove i granice ocjena
 */
export function scoreExam(qs, answers, examKey) {
  const scores = {};
  const parts = {};
  const topicBreakdown = {};
  let cor = 0;
  let total = 0;
  for (const q of qs || []) {
    const part = scoreParts(q, answers?.[q.id]);
    scores[q.id] = part ? part.correct === part.total : null;
    if (!part) continue;
    if (part.total > 1) parts[q.id] = part;
    total += part.total;
    cor += part.correct;
    const topic = topicBreakdown[q.topic || 'ostalo'] ??= { correct: 0, total: 0 };
    topic.total += part.total;
    topic.correct += part.correct;
  }
  const pct = total > 0 ? Math.round(cor / total * 100) : 0;
  return {
    scores, parts, cor, total, pct, grade: getOcjena(pct, structureFor(examKey)?.granice), bodovi: getBodovi(examKey, cor, total),
    xpGain: calcXpGain(pct, total), topicBreakdown,
  };
}
