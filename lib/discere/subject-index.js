import 'server-only'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

/** Popis uvezenih ispita predmeta (bez ijednog rješenja), ili null kad ga nema. */
export async function readSubjectIndex(subjectId) {
  try {
    const index = JSON.parse(await readFile(path.join(process.cwd(), 'content', 'discere', subjectId, 'index.json'), 'utf8'))
    return Array.isArray(index?.exams) ? index : null
  } catch (error) {
    if (error?.code !== 'ENOENT') console.error(`[discere] Popis ispita za ${subjectId} nije čitljiv.`, error)
    return null
  }
}
