import React from 'react';

/** Slika zadatka ili rješenja koju je poslužitelj već iscrtao u SVG. Boje slijede CSS varijable teme. */
export function StaticFigure({ svg }: { svg: string }) {
  return <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Zadatak ima sliku, ali je trenutačno nije moguće prikazati. */
export function MissingFigure() {
  return <div role="note" style={{ fontSize: 13, color: 'var(--muted)', padding: '4px 2px' }}>Slika nije dostupna.</div>;
}
