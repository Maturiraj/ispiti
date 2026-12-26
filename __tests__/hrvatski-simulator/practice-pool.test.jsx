// @vitest-environment happy-dom
/** Vježbe složene od više ispita koriste samo predane ispite s otvorenim rješenjima. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ExamGate, PracticePool } from '@/app/discere/hrvatski/simulator/components/ExamGate.jsx';
import { BookmarksScreen, ErrorsScreen } from '@/app/discere/hrvatski/simulator/components/ExamScreens.jsx';
import { resetExamsLoader } from '@/app/discere/hrvatski/simulator/utils/examsLoader.js';

const FREE = { subscriptionTier: 'free', isLoggedIn: true };
const STANDARD = { subscriptionTier: 'standard', isLoggedIn: true };
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
const requests = () => global.fetch.mock.calls.map(([url]) => url);

let keys;
let broken;
beforeEach(() => {
  resetExamsLoader();
  localStorage.clear();
  keys = ['2024_ljeto', '2023_ljeto', 'nepoznat'];
  broken = new Set();
  global.fetch = vi.fn(async url => {
    if (url.endsWith('/submitted')) return reply(200, { keys });
    const key = url.match(/exam\/([^?]+)/)[1];
    if (broken.has(key)) return reply(500, { error: 'Kvar.' });
    return reply(200, { qs: [{ id: '1', type: 'mc', q: 'Pitanje ' + key, sol: { cl: 'A' } }], keys: 'full' });
  });
});
afterEach(cleanup);

const pool = (userAccess, props) => render(
  <PracticePool userAccess={userAccess} onBack={() => {}} {...props}>{exams => <p>{'Spremno: ' + Object.keys(exams).join(',')}</p>}</PracticePool>
);

describe('PracticePool', () => {
  it('Standard dohvaća samo predane ispite, u vježbi', async () => {
    pool(STANDARD);
    expect(await screen.findByText('Spremno: 2024_ljeto,2023_ljeto')).toBeTruthy();
    expect(requests()).toEqual([
      '/api/sim/hrv/submitted', '/api/sim/hrv/exam/2024_ljeto?mode=practice', '/api/sim/hrv/exam/2023_ljeto?mode=practice',
    ]);
  });

  it('bez predanog ispita kaže što prvo napraviti', async () => {
    keys = [];
    pool(STANDARD);
    expect(await screen.findByText('Prvo predaj jedan ispit')).toBeTruthy();
  });

  it('jedan neuspio dohvat ne ruši ostale, a potpun kvar nudi ponovni pokušaj', async () => {
    broken = new Set(['2024_ljeto']);
    pool(STANDARD);
    expect(await screen.findByText('Spremno: 2023_ljeto')).toBeTruthy();
    cleanup();
    resetExamsLoader();
    broken.add('2023_ljeto');
    pool(STANDARD);
    const retry = await screen.findByText('Pokušaj ponovno');
    broken = new Set();
    fireEvent.click(retry);
    expect(await screen.findByText('Spremno: 2024_ljeto,2023_ljeto')).toBeTruthy();
  });

  it('besplatni plan ne dohvaća ništa', () => {
    const { container } = pool(FREE);
    expect(container.querySelector('a[href^="/pro"]')).toBeTruthy();
    cleanup();
    pool(FREE, { optional: true });
    expect(screen.getByText('Spremno:')).toBeTruthy();
    expect(requests()).toEqual([]);
  });
});

describe('ExamGate', () => {
  it('vježba bez rješenja ne ostaje u predmemoriji', async () => {
    let status = 'none';
    global.fetch = vi.fn(async () => reply(200, { qs: [], keys: status }));
    const open = () => render(<ExamGate examKey="2024_ljeto" mode="practice" onBack={() => {}}>{exam => <p>{'Ključevi: ' + exam.keys}</p>}</ExamGate>);
    open();
    expect(await screen.findByText('Ključevi: none')).toBeTruthy();
    cleanup();
    status = 'full';
    open();
    expect(await screen.findByText('Ključevi: full')).toBeTruthy();
  });
});

describe('greške i spremljena pitanja', () => {
  const exams = { '2024_ljeto': { key: '2024_ljeto', qs: [{ id: '1', type: 'mc', topic: 'jezik', q: 'Predano pitanje', sol: { cl: 'A' } }] } };

  it('popis ostaje cijeli, a vježba uzima samo predane ispite', () => {
    localStorage.setItem('discere_hrv_bookmarks', JSON.stringify({
      '2024_ljeto__1': { q: 'Predano', topic: 'jezik' }, '2023_ljeto__7': { q: 'Još nepredano', topic: 'jezik' },
    }));
    const onStartSession = vi.fn();
    render(<BookmarksScreen exams={exams} onBack={() => {}} onStartSession={onStartSession} />);
    expect(screen.getByText('Još nepredano')).toBeTruthy();
    fireEvent.click(screen.getByText(/Vježbaj bookmarce/));
    expect(onStartSession.mock.calls[0][0].qs.map(q => q.q)).toEqual(['Predano pitanje']);
  });

  it('nedostupni zadaci navode ispite koje treba predati', () => {
    const onStart = vi.fn();
    const errorTracker = {
      a: { count: 1, examKey: '2023_ljeto', qid: 7, q: 'Zadatak iz 2023.', topic: 'jezik' },
      b: { count: 1, examKey: '2024_ljeto', qid: 1, q: 'Zadatak iz 2024.', topic: 'jezik' },
    };
    const view = render(<ErrorsScreen exams={exams} explain onBack={() => {}} onStart={onStart} userData={{ errorTracker }} />);
    expect(screen.getByText('Dostupno 1 od 2. Ostali se otvaraju nakon predaje ispita iz kojih dolaze: 2023. ljeto.')).toBeTruthy();
    fireEvent.click(screen.getByText(/Vježbaj danas na redu/));
    expect(onStart.mock.calls[0][0].qs).toHaveLength(1);

    view.rerender(<ErrorsScreen exams={{}} explain onBack={() => {}} onStart={onStart} userData={{ errorTracker }} />);
    expect(screen.getByText(/^Dostupno 0 od 2\./)).toBeTruthy();
    fireEvent.click(screen.getByText(/Vježbaj danas na redu/));
    expect(onStart).toHaveBeenCalledTimes(1);
    cleanup();

    localStorage.setItem('discere_hrv_bookmarks', JSON.stringify({ '2023_ljeto__7': { q: 'Nepredano', topic: 'jezik' } }));
    render(<BookmarksScreen exams={{}} explain onBack={() => {}} onStartSession={onStart} />);
    expect(screen.getByText(/^Dostupno 0 od 1\..*2023\. ljeto/)).toBeTruthy();
    expect(screen.getByText(/Vježbaj bookmarce/).disabled).toBe(true);
  });

  it('bez plana prazna sesija vodi na zaključane vježbe', () => {
    const onStart = vi.fn();
    render(<ErrorsScreen exams={{}} onBack={() => {}} onStart={onStart}
      userData={{ errorTracker: { a: { count: 1, examKey: '2023_ljeto', qid: 7, q: 'Pitanje', topic: 'jezik' } } }} />);
    fireEvent.click(screen.getByText(/Vježbaj danas na redu/));
    expect(onStart.mock.calls[0][0].qs).toEqual([]);
  });
});
