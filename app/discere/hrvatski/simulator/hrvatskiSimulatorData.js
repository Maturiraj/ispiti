// Podaci koje preglednik smije imati: konstante i popisi, bez zadataka i rješenja (ADR-001).
// EXAMS ovdje nema `qs`, nego `qCount` i `topics`; zadatke daje utils/examsLoader.js.
// Izvor je data/exams/index.js, a JSON generira scripts/qa/gen-hrv-index.mjs.
import index from './data/simulatorIndex.json';

export const { TLBL, XP_LEVELS, LEVEL_NAMES, TOPIC_LABELS, TOPIC_GROUPS, EXAMS, ESEJI, SAZECI } = index;
