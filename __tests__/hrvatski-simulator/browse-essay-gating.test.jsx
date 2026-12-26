// @vitest-environment happy-dom
/**
 * browse-essay-gating.test.jsx
 *
 * Rješenja izvan ekrana rezultata:
 *   1) BrowseScreen ("🔎 Pregled ispita") — točna opcija, tekst odgovora i obrazloženje
 *      prikazuju se samo Standard i Pro korisniku, za ispit koji je predao.
 *   2) SamoprocjenaPanel u EssayScreens — model-ključ dolazi s poslužitelja, na zahtjev,
 *      samo za Standard i Pro i tek nakon završenog eseja.
 *
 * Politika: free korisnik smije vidjeti pitanja, opcije i pretragu, ali NE i
 * točne odgovore / obrazloženja / model-ključ. Zaključani sadržaj se ne
 * renderira — zamjenjuje ga LockedResultsBlock s CTA-om na Standard.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const TOCAN_ODGOVOR = 'Tajni točan odgovor na prvo pitanje';
const OBRAZLOZENJE = 'Tajno obrazloženje prvog pitanja';
const MODEL_KLJUC = 'Tajni model-ključ: Gregor Samsa = alijenacija.';

// Sintetički podaci umjesto pravih 4815 pitanja: popis i tekstovi eseja su u pregledniku,
// a zadatke i model-ključ daje (ovdje lažni) poslužitelj.
const h = vi.hoisted(() => ({
  esej: {
    key: '2019_ljeto_esej_A', year: 2019, season: 'ljeto', razina: 'A',
    naslov: 'Preobražaj i otuđenje',
    trajanje: 160, minRijeci: 350, maxRijeci: 500,
    tekstovi: [{ naslov: 'Franz Kafka, Preobražaj', tekst: 'Prvi odlomak.\n\nDrugi odlomak.' }],
    smjernice: ['Odredi književnu vrstu.', 'Objasni odnos Gregora i obitelji.'],
  },
}));
vi.mock('@/app/discere/hrvatski/simulator/hrvatskiSimulatorData', () => ({
  XP_LEVELS: [0, 100, 300, 600, 1000],
  LEVEL_NAMES: ['Početnik', 'Napredni'],
  TLBL: { mc: 'Višestruki izbor', sa: 'Kratki odgovor', es: 'Esej', saz: 'Sažetak', mat: 'Povezivanje' },
  TOPIC_LABELS: { jezik: 'Hrvatski jezik' },
  TOPIC_GROUPS: {},
  EXAMS: { '2019_ljeto_A': { key: '2019_ljeto_A', year: 2019, season: 'ljeto', razina: 'A', pravi: true, qCount: 2, topics: { jezik: 2 } } },
  SAZECI: {},
  ESEJI: { '2019_ljeto_esej_A': h.esej },
}));
vi.mock('@/app/discere/hrvatski/simulator/data/esejiTekstovi.json', () => ({
  default: { ESEJI: { '2019_ljeto_esej_A': h.esej }, SAZECI: {} },
}));

const { BrowseScreen } = await import('@/app/discere/hrvatski/simulator/components/BrowseScreen.jsx');
const { EssayMode } = await import('@/app/discere/hrvatski/simulator/components/essay/EssayScreens.jsx');
const { resetExamsLoader } = await import('@/app/discere/hrvatski/simulator/utils/examsLoader.js');

const PUBLIC_QS = [
  { id: '1', type: 'mc', topic: 'jezik', q: 'Prvo pitanje o Kafkinu Preobražaju?', opts: ['Prva opcija', 'Druga opcija', 'Treća opcija', 'Četvrta opcija'] },
  { id: '2', type: 'sa', topic: 'jezik', q: 'Drugo pitanje o Šenoinu Prijanu Lovri?' },
];
const SECRETS = {
  1: { sol: { cl: 'B', ans: TOCAN_ODGOVOR }, exp: OBRAZLOZENJE },
  2: { sol: { ex: 'Tajni referentni odgovor na drugo pitanje' } },
};
let submitted;
const requests = () => global.fetch.mock.calls.map(([url]) => url);
const json = body => ({ ok: true, status: 200, json: async () => body });

const FREE_ACCESS = { subscriptionTier: 'free', isLoggedIn: true };
const STANDARD_ACCESS = { subscriptionTier: 'standard', isLoggedIn: true };

beforeEach(() => {
  localStorage.clear();
  resetExamsLoader();
  submitted = true;
  global.fetch = vi.fn(async url => {
    if (url.includes('/essay/')) return json({ ocjenaKljuc: MODEL_KLJUC });
    const open = url.endsWith('mode=practice') && submitted;
    return json({
      qs: PUBLIC_QS.map(q => open ? { ...q, ...SECRETS[q.id] } : q),
      keys: open ? 'full' : 'none',
    });
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function otvoriPregled(props) {
  const view = render(<BrowseScreen onBack={() => {}} {...props} />);
  fireEvent.click(screen.getByText(/2019\. — Ljetni rok/));
  await screen.findByText('Prvo pitanje o Kafkinu Preobražaju?');
  return view;
}

describe('BrowseScreen — pregled ispita ne smije curiti rješenja', () => {
  it('free: pitanja i opcije vidljivi, točan odgovor/obrazloženje/✓ nisu, CTA na Standard postoji', async () => {
    const { container } = await otvoriPregled({ userAccess: FREE_ACCESS });
    expect(requests()).toEqual(['/api/sim/hrv/exam/2019_ljeto_A?mode=exam']);
    expect(screen.getByText('B. Druga opcija')).toBeTruthy();

    expect(container.textContent).not.toContain(TOCAN_ODGOVOR);
    expect(container.textContent).not.toContain(OBRAZLOZENJE);
    expect(container.textContent).not.toContain('Tajni referentni odgovor na drugo pitanje');
    expect(container.textContent).not.toContain('✓');
    expect(container.querySelector('a[href^="/pro?from=hrv-browse"]')).toBeTruthy();
  });

  it('free: pretraga po tekstu točnog odgovora ne smije otkriti koje pitanje ga sadrži', async () => {
    await otvoriPregled({ userAccess: FREE_ACCESS });
    fireEvent.change(screen.getByPlaceholderText(/Pretraži pitanja/), { target: { value: TOCAN_ODGOVOR } });
    expect(screen.queryByText('Prvo pitanje o Kafkinu Preobražaju?')).toBeNull();
    expect(screen.getByText(/^0 pitanja/)).toBeTruthy();
  });

  it('free: pretraga svih ispita je zaključana i ne dohvaća nijedan ispit', () => {
    const { container } = render(<BrowseScreen onBack={() => {}} initialGlobal={true} userAccess={FREE_ACCESS} />);
    expect(container.querySelector('a[href^="/pro?from=hrv-browse"]')).toBeTruthy();
    expect(requests()).toEqual([]);
  });

  it('standard: točan odgovor, obrazloženje i ✓ oznaka su u DOM-u, bez zaključanog bloka', async () => {
    const { container } = render(<BrowseScreen onBack={() => {}} initialGlobal={true} userAccess={STANDARD_ACCESS} />);
    expect(await screen.findByText(TOCAN_ODGOVOR)).toBeTruthy();
    expect(screen.getByText('💡 ' + OBRAZLOZENJE)).toBeTruthy();
    expect(container.textContent).toContain('✓');
    expect(container.querySelector('a[href^="/pro?from=hrv-browse"]')).toBeNull();
  });

  it('standard: ispit koji nije predan ima zadatke bez rješenja i kaže zašto', async () => {
    submitted = false;
    const { container } = await otvoriPregled({ userAccess: STANDARD_ACCESS });
    expect(container.textContent).not.toContain(TOCAN_ODGOVOR);
    expect(screen.getByText(/samo za ispite koje si predao/)).toBeTruthy();
  });

  it('standard: pretraga po tekstu točnog odgovora pronalazi pitanje', async () => {
    render(<BrowseScreen onBack={() => {}} initialGlobal={true} initialSearch={TOCAN_ODGOVOR} userAccess={STANDARD_ACCESS} />);
    expect(await screen.findByText('Prvo pitanje o Kafkinu Preobražaju?')).toBeTruthy();
  });
});

function otvoriEsej(userAccess) {
  const res = render(
    <EssayMode esejKey="2019_ljeto_esej_A" onBack={() => {}} userData={{}} isPro={false} onPaywall={() => {}} userAccess={userAccess} />
  );
  fireEvent.click(screen.getByText(/Počni pisati esej/));
  return res;
}
function zavrsiEsej() {
  fireEvent.change(screen.getByPlaceholderText(/Ovdje piši školski esej/), { target: { value: 'riječ '.repeat(60) } });
  fireEvent.click(screen.getByText('Završi esej ✓'));
}

describe('EssayScreens — model-ključ eseja je Standard sadržaj', () => {
  it('free: ključ se ne traži ni nakon završetka, nema gumba za otkrivanje, CTA na Standard postoji', () => {
    const { container } = otvoriEsej(FREE_ACCESS);
    zavrsiEsej();

    // Samoprovjera po smjernicama ostaje besplatna (smjernice se pojavljuju i u
    // sklopivom bloku iznad, pa getAllByText).
    expect(screen.getAllByText('Odredi književnu vrstu.').length).toBeGreaterThan(0);
    expect(screen.getByText(/Samoprovjera i model-ključ/)).toBeTruthy();

    expect(requests()).toEqual([]);
    expect(screen.queryByText(/Pokaži što se očekivalo/)).toBeNull();
    expect(container.querySelector('a[href^="/pro?from=hrv-esej"]')).toBeTruthy();
  });

  it('standard: ključ se dohvaća klikom, i to tek nakon završenog eseja', async () => {
    const { container } = otvoriEsej(STANDARD_ACCESS);

    expect(container.querySelector('a[href^="/pro?from=hrv-esej"]')).toBeNull();
    expect(screen.queryByText(/Pokaži što se očekivalo/)).toBeNull();
    expect(screen.getByText(/otvara kad završiš esej/)).toBeTruthy();
    zavrsiEsej();
    expect(requests()).toEqual([]);
    fireEvent.click(screen.getByText(/Pokaži što se očekivalo/));
    expect(await screen.findByText(MODEL_KLJUC)).toBeTruthy();
    expect(requests()).toEqual(['/api/sim/hrv/essay/2019_ljeto_esej_A']);
  });
});
