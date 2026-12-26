// Struktura ispita iz hrvatskog po roku: cjeline, minute, bodovi, težine i granice ocjena.
// Jedini izvor je rokovi.json. Oblik cjelina isti je kao u
// lib/engleski-simulator/examStructure.js, da se poslije mogu voditi zajedno.
// Vrijednost navedena u `nepotvrdeno` (npr. "test.minutes") još nije provjerena u knjižici tog
// roka; kad se potvrdi, ispravi je i ukloni s popisa. Bez uvjeta po godinama.
import rokovi from './rokovi.json' with { type: 'json' };

/**
 * Struktura roka, ili null za vježbu složenu od više ispita. Težina cjeline je njezin udio
 * u ukupnim bodovima ispita.
 *
 * @returns {{blocks: Array<{id: string, label: string, sections: string[], minutes: number,
 *   points: number, weight: number, minWords?: number, maxWords?: number}>,
 *   granice: number[], nepotvrdeno: string[]}|null}
 */
export function structureFor(examKey) {
  if (!Object.hasOwn(rokovi, examKey ?? '')) return null;
  const rok = rokovi[examKey];
  const all = rok.blocks.reduce((sum, block) => sum + block.points, 0);
  return { ...rok, blocks: rok.blocks.map(block => ({ ...block, weight: block.points / all })) };
}

/** Jedna cjelina roka: "test", "esej" ili "sazetak". */
export function blockFor(examKey, id) {
  return structureFor(examKey)?.blocks.find(block => block.id === id) ?? null;
}

/** Granice za vježbe koje nemaju vlastiti rok (približne). */
export const OPCE_GRANICE = Object.freeze([50, 60, 75, 90]);

/** Ključ roka kojemu esej ili sažetak pripada. */
export function rokEseja({ year, season, razina, jedinstven }) {
  return `${year}_${season}${jedinstven || !razina ? '' : `_${razina}`}`;
}
