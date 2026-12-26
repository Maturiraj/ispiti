import React from 'react';

/** Slika zadatka ili rješenja koju je poslužitelj već iscrtao u SVG. Boje slijede CSS varijable teme. */
export function StaticFigure({ svg }: { svg: string }) {
  return <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: svg }} />;
}
