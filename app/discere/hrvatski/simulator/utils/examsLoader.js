// Dohvat hrvatskih ispita s poslužitelja (ADR-001). Preglednik statički ima samo popis
// ispita; zadaci stižu po ispitu, a rješenja samo u vježbi već predanog ispita.
import { isAbortError, timeoutSignal } from '@/lib/engleski-simulator/fetchTimeout';
import { ExamLoadError, mapWithLimit } from '@/lib/discere/exam-client';
import { EXAMS } from '../hrvatskiSimulatorData';

const TIMEOUT_MS = 20000;
const CONCURRENCY = 6;

async function getJson(url, message, { timeoutMs = TIMEOUT_MS, ...init } = {}) {
  let res;
  try {
    res = await fetch(url, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...(init.body && { 'Content-Type': 'application/json' }) },
      signal: timeoutSignal(timeoutMs),
      ...init,
    });
  } catch (err) {
    throw new ExamLoadError(isAbortError(err) ? 'Dohvat je predugo trajao.' : 'Mreža nije dostupna.', 0);
  }
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ExamLoadError(res.status === 401 ? 'Sesija je istekla. Prijavi se ponovno.' : payload?.error || message, res.status);
  }
  return payload;
}

/** `${način}|${ključ}` → Promise ispita. Način je dio ključa jer vježba smije nositi rješenja. */
const cache = new Map();

/**
 * @param {string} key
 * @param {'exam'|'practice'} mode
 * @returns {Promise<object>} zapis iz popisa uz `qs`, `keys` i `awaitingSubmission`
 */
export function loadExam(key, mode) {
  const id = `${mode}|${key}`;
  if (cache.has(id)) return cache.get(id);
  const request = getJson(`/api/sim/hrv/exam/${encodeURIComponent(key)}?mode=${mode}`, 'Ispit se ne može učitati.')
    .then(({ qs, keys, awaitingSubmission = false }) => {
      // Vježba bez rješenja vrijedi samo do predaje, a ona se može dogoditi i u drugoj kartici.
      if (mode === 'practice' && keys !== 'full') cache.delete(id);
      return { ...EXAMS[key], key, qs, keys, awaitingSubmission };
    })
    .catch(err => { cache.delete(id); throw err; });
  cache.set(id, request);
  return request;
}

/** Dohvati više ispita; pojedinačni kvar ne ruši ostale. Baca samo kad ne stigne nijedan. */
export async function loadExams(keys, mode) {
  const byKey = {};
  const errors = await mapWithLimit(keys, CONCURRENCY, async key => { byKey[key] = await loadExam(key, mode); });
  if (keys.length && errors.length === keys.length) throw errors[0];
  return Object.fromEntries(keys.filter(key => byKey[key]).map(key => [key, byKey[key]]));
}

/** Predani ispiti s otvorenim rješenjima: jedini izvor vježbi složenih od više ispita. */
export async function loadUnlockedExams() {
  const { keys } = await getJson('/api/sim/hrv/submitted', 'Popis predanih ispita trenutno nije dostupan.');
  const exams = await loadExams(keys.filter(key => EXAMS[key]), 'practice');
  return Object.fromEntries(Object.entries(exams).filter(([, exam]) => exam.keys === 'full'));
}

const submitText = (key, body, message, timeoutMs) => getJson(`/api/sim/hrv/essay/${encodeURIComponent(key)}`, message,
  { method: 'POST', body: JSON.stringify(body), timeoutMs });

/** Model-ključ eseja, uz predani tekst. */
export async function loadEssayKey(key, text) {
  return (await submitText(key, { text }, 'Model-ključ se ne može učitati.')).ocjenaKljuc;
}

/** AI ocjena eseja ili sažetka. Uputu i kriterije slaže poslužitelj. */
export function reviewText(key, text) {
  return submitText(key, { text, review: true }, 'AI ocjena trenutno nije dostupna.', 60000);
}

/** Odbaci dohvaćene ispite, npr. pri promjeni računa: vježba nosi rješenja tog učenika. */
export function resetExamsLoader() {
  cache.clear();
}
