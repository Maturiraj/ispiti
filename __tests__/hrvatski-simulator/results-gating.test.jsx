// @vitest-environment happy-dom
/**
 * results-gating.test.jsx
 *
 * Renderira Sim (app/discere/hrvatski/simulator/components/Sim.jsx) izravno,
 * s malim sintetičkim ispitom (5 mc pitanja), i provjerava:
 *   - free korisnik nakon predaje ispita vidi ocjenu/postotak, ali NE vidi
 *     obrazloženja ni točne odgovore (canSeeHrvAnalysis === false) i vidi
 *     CTA link prema /pro?from=hrv-results
 *   - standard korisnik vidi punu razradu (obrazloženja, "Pregled pitanja")
 *     bez ijednog zaključanog bloka
 *   - pravi ispit ocjenjuje poslužitelj: rješenja nema prije predaje, pala predaja se
 *     ponavlja s istim attemptId, a ponovljen ispit i percentil prate njegov odgovor
 *   - paywall gate za vježbanje (FREE_LIMIT=3) pojavljuje se na 4. pitanju
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import { Sim } from '@/app/discere/hrvatski/simulator/components/Sim.jsx';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/discere/hrvatski/simulator',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ user: null, isPro: false, isPaid: false, loading: false }),
}));

vi.mock('@/lib/discere-sim-state', () => ({}));
vi.mock('@/lib/sim-progress', () => ({}));
vi.mock('@/lib/analytics/tracker', () => ({}));
vi.mock('canvas-confetti', () => ({ default: vi.fn() }));

/** Ispit kakav stiže s poslužitelja: bez rješenja. Točan je uvijek odgovor A. */
function mkExam(key, year, extra) {
  const qs = Array.from({ length: 5 }, (_, i) => ({
    id: String(i + 1),
    type: 'mc',
    topic: 'jezik',
    q: `Pitanje broj ${i + 1}?`,
    opts: ['Prva opcija', 'Druga opcija', 'Treća opcija', 'Četvrta opcija'],
  }));
  return { key, year, season: 'ljeto', razina: 'B', label: 'B', qs, ...extra };
}

let paid;
let respond;
const reply = (status, body, headers = {}) => ({ ok: status < 400, status, json: async () => body, headers: new Headers(headers) });
function gradeReply({ answers }, extra) {
  const ids = ['1', '2', '3', '4', '5'];
  const scores = Object.fromEntries(ids.map(id => [id, answers[id] === 'A']));
  const cor = ids.filter(id => scores[id]).length;
  return reply(200, {
    pct: cor * 20, grade: cor === 5 ? 5 : 1, cor, total: 5, bodovi: cor * 16, xpGain: 30, scores,
    officialAnswers: Object.fromEntries(ids.map(id => [id, 'A'])),
    ...(paid && { details: Object.fromEntries(ids.map(id => [id, { sol: { cl: 'A' }, exp: `Obrazloženje za pitanje ${id}.` }])) }),
    ...extra,
  });
}
const gradeCalls = () => global.fetch.mock.calls.filter(([url]) => url === '/api/sim/hrv/grade').map(([, init]) => JSON.parse(init.body));

const FREE_ACCESS = { subscriptionTier: 'free', isLoggedIn: true };
const STANDARD_ACCESS = { subscriptionTier: 'standard', isLoggedIn: true };

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  paid = false;
  respond = body => gradeReply(body);
  global.fetch = vi.fn(async (url, init) => url === '/api/sim/hrv/grade'
    ? respond(JSON.parse(init.body))
    : reply(200, { n: 0, percentile: null }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const flush = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

// Odgovori na svako pitanje (opcija A) i predaje ispit klikom na "Sljedeće →" / "Završi ispit ✓".
async function answerAllAndSubmit(qCount) {
  for (let i = 0; i < qCount - 1; i++) {
    fireEvent.click(screen.getByText('Prva opcija'));
    fireEvent.click(screen.getByText(/Sljedeće/));
  }
  fireEvent.click(screen.getByText('Prva opcija'));
  fireEvent.click(screen.getByText(/Završi ispit/));
  await flush();
}

async function takeExam(props) {
  const view = render(
    <Sim exam={mkExam('2019_ljeto_B', 2019)} examMode={true} practice={false} isPaid={paid}
      userAccess={paid ? STANDARD_ACCESS : FREE_ACCESS} onExit={() => {}} onDone={() => {}} {...props} />
  );
  // Preskoči 3-2-1 odbrojavanje ispitnog moda.
  for (let i = 0; i < 4; i++) await flush(1000);
  await answerAllAndSubmit(5);
  return view;
}

describe('rezultati ispita — gating po planu (examMode)', () => {
  it('free korisnik: ocjena, točno/netočno i službeni odgovori vidljivi, obrazloženja nisu, CTA prema Standardu', async () => {
    const { container } = await takeExam();

    expect(screen.getByText('okvirna ocjena')).toBeTruthy();
    expect(screen.getByText('100%')).toBeTruthy();
    expect(screen.getByText('Službeni odgovori')).toBeTruthy();
    expect(screen.getAllByText(/✓ Točno/)).toHaveLength(5);

    // Razrada rezultata (obrazloženja, opcije, "Pregled pitanja") ne smije biti u DOM-u.
    expect(screen.queryByText(/Obrazloženje za pitanje/)).toBeNull();
    expect(screen.queryByText('Prva opcija')).toBeNull();
    expect(container.querySelector('.revlist')).toBeNull();
    expect(container.querySelector('a[href^="/pro?from=hrv-results"]')).toBeTruthy();
  });

  it('standard korisnik: obrazloženja i "Pregled pitanja" u DOM-u, bez zaključanog bloka', async () => {
    paid = true;
    const { container } = await takeExam();

    expect(screen.getByText('okvirna ocjena')).toBeTruthy();
    expect(screen.getByText('100%')).toBeTruthy();
    expect(screen.getByText(/Pregled pitanja/)).toBeTruthy();
    expect(screen.getByText('Obrazloženje za pitanje 1.')).toBeTruthy();
    expect(container.querySelector('a[href^="/pro?from=hrv-results"]')).toBeNull();
  });
});

describe('predaja poslužitelju', () => {
  const draft = () => JSON.parse(localStorage.getItem('discere_exam_2019_ljeto_B'));

  it('pala predaja čuva odgovore i ponavlja se s istim attemptId', async () => {
    respond = () => { throw new Error('mreža'); };
    const onDone = vi.fn();
    await takeExam({ onDone });
    expect(screen.getByText('Predaja još nije potvrđena')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    expect(draft().answers['1']).toBe('A');

    respond = body => gradeReply(body);
    fireEvent.click(screen.getByText('Pokušaj ponovno'));
    await flush();
    expect(screen.getByText('okvirna ocjena')).toBeTruthy();
    const [first, second] = gradeCalls();
    expect(second.attemptId).toBe(first.attemptId);
    expect(second.answers).toEqual(first.answers);
    expect(first).toMatchObject({ examKey: '2019_ljeto_B', examMode: true });
    expect(draft()).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone.mock.calls[0][0]).toMatchObject({ pct: 100, xpGain: 30, repeated: false, serverSaved: true });
  });

  it('kratko ograničenje odbroji i samo ponovi predaju', async () => {
    let calls = 0;
    respond = body => ++calls === 1 ? reply(429, { error: 'Pričekaj.' }, { 'Retry-After': '3' }) : gradeReply(body);
    await takeExam();
    expect(screen.getByText('Ponovni pokušaj za 3 s')).toBeTruthy();
    for (let i = 0; i < 3; i++) await flush(1000);
    expect(screen.getByText('okvirna ocjena')).toBeTruthy();
    expect(new Set(gradeCalls().map(c => c.attemptId)).size).toBe(1);
  });

  it('nepotvrđena predaja šalje se kad se ispit ponovno otvori, i nakon isteka roka', async () => {
    respond = () => { throw new Error('mreža'); };
    await takeExam();
    cleanup();
    localStorage.setItem('discere_exam_2019_ljeto_B', JSON.stringify({ ...draft(), deadline: Date.now() - 1000 }));
    respond = body => gradeReply(body);
    render(<Sim exam={mkExam('2019_ljeto_B', 2019)} examMode={true} practice={false} userAccess={FREE_ACCESS} onExit={() => {}} />);
    await flush();
    expect(screen.getByText('okvirna ocjena')).toBeTruthy();
    const [first, second] = gradeCalls();
    expect(second).toMatchObject({ attemptId: first.attemptId, answers: first.answers });
  });

  describe('vlasnik nacrta', () => {
    const KEY = 'discere_exam_2019_ljeto_B';
    const answers = { 1: 'A', 2: 'B' };
    const saved = extra => localStorage.setItem(KEY, JSON.stringify({
      deadline: Date.now() - 1000, answers, cur: 0, pending: { attemptId: 'stari-pokusaj', answers: JSON.stringify(answers) }, ...extra,
    }));
    const open = async () => {
      render(<Sim userId="b" exam={mkExam('2019_ljeto_B', 2019)} examMode={true} practice={false} userAccess={FREE_ACCESS} onExit={() => {}} />);
      await flush();
    };

    it('nepotvrđena predaja drugog učenika ne šalje se i ne prikazuje', async () => {
      saved({ owner: 'a' });
      await open();
      expect(gradeCalls()).toHaveLength(0);
      expect(screen.queryByText(/Jesu li ovi odgovori tvoji/)).toBeNull();
      expect(draft()).toMatchObject({ owner: 'b', answers: {} });
    });

    it('vlastita se šalje sama', async () => {
      saved({ owner: 'b' });
      await open();
      expect(gradeCalls()).toHaveLength(1);
      expect(gradeCalls()[0]).toMatchObject({ attemptId: 'stari-pokusaj', answers });
    });

    it('stari zapis bez vlasnika čeka odluku učenika', async () => {
      saved();
      await open();
      expect(gradeCalls()).toHaveLength(0);
      fireEvent.click(screen.getByText('Moji su, predaj'));
      await flush();
      expect(gradeCalls()).toHaveLength(1);
    });

    it('stari zapis u tijeku nastavlja se nakon potvrde, ili se odbacuje', async () => {
      window.confirm = vi.fn(() => true);
      saved({ deadline: Date.now() + 600000, pending: null });
      await open();
      fireEvent.click(screen.getByText('Moji su, nastavi'));
      await flush();
      expect(draft()).toMatchObject({ owner: 'b', answers });
      cleanup();
      saved({ deadline: Date.now() + 600000, pending: null });
      await open();
      fireEvent.click(screen.getByText('Nisu moji, odbaci'));
      await flush();
      expect(draft()).toMatchObject({ owner: 'b', answers: {} });
      expect(gradeCalls()).toHaveLength(0);
    });
  });

  it.each([[404, true], [400, true], [401, false], [500, false]])('odgovor %s: predaja se može odbaciti: %s', async (status, canDiscard) => {
    respond = () => reply(status, { error: 'Ne ide.' });
    const onExit = vi.fn();
    await takeExam({ onExit });
    expect(draft().pending).toBeTruthy();
    const button = screen.queryByText('Odbaci predaju');
    expect(!!button).toBe(canDiscard);
    if (!button) return;
    window.confirm = vi.fn(() => false);
    fireEvent.click(button);
    expect(draft().pending).toBeTruthy();
    window.confirm = vi.fn(() => true);
    fireEvent.click(button);
    expect(draft()).toBeNull();
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('ponovljen ispit je vježba: bez XP-a i percentila', async () => {
    respond = body => gradeReply(body, { repeated: true, xpGain: 0 });
    const onDone = vi.fn();
    await takeExam({ onDone });
    expect(screen.getByText(/Ovaj si ispit već predao/)).toBeTruthy();
    expect(screen.queryByText(/XP zarađeno/)).toBeNull();
    expect(onDone.mock.calls[0][0].repeated).toBe(true);
    expect(global.fetch.mock.calls.some(([url]) => url.includes('percentile'))).toBe(false);
  });
});

describe('vježba prije prve predaje', () => {
  const practise = async props => {
    paid = true;
    const onDone = vi.fn();
    render(<Sim exam={mkExam('2019_ljeto_B', 2019, { awaitingSubmission: true })} examMode={false} practice={true} isPaid={true}
      userAccess={STANDARD_ACCESS} onExit={() => {}} onDone={onDone} {...props} />);
    fireEvent.click(screen.getByText('Prva opcija'));
    expect(screen.queryByText('Provjeri')).toBeNull();
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByText('Pit. 2 / 5')).toBeTruthy();
    fireEvent.click(screen.getByText(/Prethodno/));
    expect(screen.getByText(/otvaraju se nakon prve predaje/)).toBeTruthy();
    await answerAllAndSubmit(5);
    return onDone;
  };

  it('nema provjere po zadatku, a na kraju daje samo zbroj, bez povijesti i XP-a', async () => {
    respond = () => reply(200, { pct: 80, grade: 4, cor: 4, total: 5, bodovi: 64, awaitingSubmission: true });
    const onDone = await practise();
    expect(screen.getByText('Ocjena 4 · 80 % · 4 od 5 točno')).toBeTruthy();
    expect(screen.queryByText('okvirna ocjena')).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    expect(gradeCalls()).toHaveLength(1);
    expect(gradeCalls()[0]).toMatchObject({ examMode: false });
  });

  it('nepotpuna vježba vraća učenika na zadatke', async () => {
    respond = () => reply(422, { error: 'Odgovori na sve zadatke.' });
    await practise();
    expect(screen.getByText('Odgovori na sve zadatke.')).toBeTruthy();
    expect(screen.queryByText('Pokušaj ponovno')).toBeNull();
    fireEvent.click(screen.getByText('Natrag na zadatke'));
    expect(screen.getByText('Pit. 5 / 5')).toBeTruthy();
  });
});

it('vježba s otvorenim rješenjima provjerava zadatak bez mreže', () => {
  const exam = mkExam('2019_ljeto_B', 2019);
  exam.qs = exam.qs.map(q => ({ ...q, sol: { cl: 'B' }, exp: 'Objašnjenje.', distraktori: { A: 'Zašto nije A.' } }));
  render(<Sim exam={exam} examMode={false} practice={true} isPaid={true} userAccess={STANDARD_ACCESS} onExit={() => {}} />);
  fireEvent.click(screen.getByText('Prva opcija'));
  fireEvent.click(screen.getByText('Provjeri'));
  expect(screen.getByText('Objašnjenje.')).toBeTruthy();
  expect(screen.getByText('Zašto nije A.')).toBeTruthy();
  expect(global.fetch).not.toHaveBeenCalled();
});

describe('percentil', () => {
  const percentileCalls = () => global.fetch.mock.calls.filter(([url]) => String(url).includes('/api/discere/percentile'));

  it.each([[true, 1], [false, 0]])('traži se tek nakon potvrđenog spremanja (spremljeno: %s)', async (ok, calls) => {
    let confirm;
    respond = body => new Promise(resolve => { confirm = () => resolve(gradeReply(body, ok ? {} : { serverSaved: false })); });
    await takeExam();
    expect(screen.getByText('Predajem ispit…')).toBeTruthy();
    expect(percentileCalls()).toHaveLength(0);
    confirm();
    await flush();
    expect(percentileCalls()).toHaveLength(calls);
  });
});

describe('paywall gate za vježbanje (FREE_LIMIT)', () => {
  // Poslužitelj besplatnoj vježbi daje samo prva tri zadatka, bez iznimke po ispitu.
  it.each([['2019_ljeto_B', 2019], ['2016_ljeto_B', 2016]])('%s: gate se pojavljuje na 4. pitanju', (key, year) => {
    const exam = mkExam(key, year);
    exam.qs = exam.qs.slice(0, 3);
    render(
      <Sim exam={exam} examMode={false} practice={true} isPaid={false} userAccess={FREE_ACCESS} onExit={() => {}} />
    );
    expect(screen.getByText('Pit. 1 / 80')).toBeTruthy();
    fireEvent.click(screen.getByText(/Sljedeće/));
    fireEvent.click(screen.getByText(/Sljedeće/));
    fireEvent.click(screen.getByText(/Sljedeće/));

    expect(screen.queryByText(/^Pit\./)).toBeNull();
    expect(screen.getByText(/pitanja gotovo/)).toBeTruthy();
  });
});
