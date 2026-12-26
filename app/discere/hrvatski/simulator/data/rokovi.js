// Trajanje, bodovi i granice ocjena po roku. Jedini izvor: rokovi.json.
// Vrijednost navedena u `nepotvrdeno` još nije provjerena u knjižici tog roka;
// kad se potvrdi, ispravi je i ukloni njezin naziv s popisa. Bez uvjeta po godinama.
import rokovi from './rokovi.json' with { type: 'json' };

/** @returns {object|null} podaci roka, ili null za vježbu složenu od više ispita */
export function getRok(examKey) {
  return Object.hasOwn(rokovi, examKey ?? '') ? rokovi[examKey] : null;
}

/** Granice za vježbe koje nemaju vlastiti rok (približne). */
export const OPCE_GRANICE = Object.freeze([50, 60, 75, 90]);

/** Ključ roka kojemu esej ili sažetak pripada. */
export function rokEseja({ year, season, razina, jedinstven }) {
  return `${year}_${season}${jedinstven || !razina ? '' : `_${razina}`}`;
}
