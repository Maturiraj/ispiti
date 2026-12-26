// @ts-nocheck
'use client';
/* Službeni ispiti s poslužitelja (ADR-001): dohvat pitanja, provjera jednog zadatka i
   spajanje odgovora ocjenjivanja s pitanjima. Uvezeni ispiti ovdje ne prolaze. */
import React from 'react';
import { isAbortError, timeoutSignal } from '@/lib/engleski-simulator/fetchTimeout';
import { GradeError, newAttemptId, submitGrade } from '@/lib/discere/grade-client';
import { getSummary } from './exams';
import { __imgKey } from './runtime';
import { MissingFigure, StaticFigure } from '../viz/static-figure';

const FETCH_TIMEOUT_MS = 20000;

const figure = (svg) => () => React.createElement(StaticFigure, { svg });

// Slika rješenja stiže kao SVG tekst, a ekrani je crtaju kao komponentu.
function withSolutionFigure(q) {
  if (!q.sol || !q.sol.svg) return q;
  const { svg, ...rest } = q.sol;
  const out = { ...q };
  out.sol = rest;
  out.sol.svgFn = figure(svg);
  return out;
}

/** Dohvati ispit. `keys` je "full" samo kad poslužitelj šalje rješenja svih zadataka. */
export async function fetchExam(key, mode) {
  let res;
  try {
    res = await fetch('/api/sim/mat/exam/' + encodeURIComponent(key) + '?mode=' + mode, {
      credentials: 'same-origin', headers: { Accept: 'application/json' }, signal: timeoutSignal(FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(isAbortError(err) ? 'Dohvat ispita je predugo trajao.' : 'Mreža nije dostupna.');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) {
    const err = new Error('Dohvat ispita nije uspio.');
    if (res.status === 401) err.userMessage = 'Sesija je istekla. Prijavi se pa pokušaj ponovno.';
    else if (res.status === 429 && body && body.error) err.userMessage = body.error;
    throw err;
  }
  // Ruta koristi tekstualne oznake, a spremljene oznake i greške izvorni oblik iz sažetka.
  const rows = (getSummary() || {})[key] || [];
  const ids = new Map(rows.map((row) => [String(row.id), row.id]));
  const qImages = {};
  const qs = (body.qs || []).map(({ figure: svg, ...source }) => {
    const q = withSolutionFigure({ ...source, id: ids.get(source.id) ?? source.id });
    if (svg) qImages[__imgKey(key, q)] = figure(svg);
    else if (q.figureMissing) {
      q.img = true;
      qImages[__imgKey(key, q)] = () => React.createElement(MissingFigure);
    }
    return q;
  });
  return { qs, qImages, keys: body.keys, awaitingSubmission: !!body.awaitingSubmission,
    preview: mode === 'practice' && qs.length < rows.length };
}

/** Provjeri jedan zadatak u vježbi. Vraća samo točno ili netočno. */
export async function checkOne(examKey, qid, answer) {
  const result = await submitGrade('mat', {
    examKey, answers: { [qid]: answer }, examMode: false, attemptId: newAttemptId(), checkOnly: true,
  });
  const ok = result && result.scores && result.scores[String(qid)];
  if (typeof ok !== 'boolean') throw new GradeError('Ovaj se zadatak ne može automatski provjeriti.', 400);
  return ok;
}

/** Pitanja s ishodom poslužitelja (`_ok`), službenim odgovorom i razradom ako je stigla. */
export function gradedQuestions(qs, result) {
  return qs.map((q) => {
    const id = String(q.id);
    return withSolutionFigure({
      ...q,
      ...((result.details || {})[id] || {}),
      _ok: (result.scores || {})[id] ?? null,
      _official: (result.officialAnswers || {})[id],
    });
  });
}

/** Isto pitanje za novu sesiju: bez ishoda prijašnje predaje. */
export function withoutResult({ _ok, _official, ...q }) {
  return q;
}
