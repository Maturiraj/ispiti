'use client';
import { useEffect, useState } from 'react';
import { canSeeDiscereAnalysis } from '@/components/discere/paywall/paywallHelpers';
import LockedResultsBlock from '@/components/discere/paywall/LockedResultsBlock';
import { loadExam, loadUnlockedExams } from '../utils/examsLoader';

/** Dohvat s ponovnim pokušajem. `null` umjesto funkcije znači da se ništa ne traži. */
export function useLoad(load, deps) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ status: 'loading' });
  useEffect(() => {
    if (!load) return undefined;
    let alive = true;
    setState({ status: 'loading' });
    load().then(
      data => { if (alive) setState({ status: 'ready', data }); },
      error => { if (alive) setState({ status: 'error', error }); },
    );
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);
  return { ...state, retry: () => setAttempt(n => n + 1) };
}

function Card({ title, text, children, onBack }) {
  return (
    <div style={{ maxWidth: 520, margin: '64px auto', padding: '0 20px', textAlign: 'center' }}>
      {title && <h2 style={{ fontFamily: 'var(--fh)', fontSize: 20, marginBottom: 8 }}>{title}</h2>}
      {text && <p style={{ color: 'var(--muted)', fontSize: 14, lineHeight: 1.6, marginBottom: 20 }}>{text}</p>}
      <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
        {onBack && <button className="btn btn-g" onClick={onBack}>← Natrag</button>}
        {children}
      </div>
    </div>
  );
}

export function LoadStatus({ state, onBack, label = 'Učitavam…' }) {
  if (state.status === 'error') {
    return (
      <div role="alert">
        <Card title="Učitavanje nije uspjelo" text={state.error?.message} onBack={onBack}>
          <button className="btn btn-p" onClick={state.retry}>Pokušaj ponovno</button>
        </Card>
      </div>
    );
  }
  return <div role="status"><Card text={label} onBack={onBack} /></div>;
}

/** Učita jedan ispit u traženom načinu rada pa iscrta `children(exam)`. */
export function ExamGate({ examKey, mode, onBack, children }) {
  const state = useLoad(() => loadExam(examKey, mode), [examKey, mode]);
  // Stanje prethodnog ispita ne smije se iscrtati uz novi ključ.
  if (state.status === 'ready' && state.data.key === examKey) return children(state.data);
  return <LoadStatus state={state.status === 'ready' ? { status: 'loading' } : state} onBack={onBack} label="Učitavam ispit…" />;
}

export function PracticeLocked({ userAccess, onBack }) {
  if (canSeeDiscereAnalysis(userAccess)) {
    return (
      <Card
        title="Prvo predaj jedan ispit"
        text="Ova se vježba slaže od zadataka iz ispita koje si već predao/la u ispitnom modu."
        onBack={onBack}
      />
    );
  }
  return (
    <div style={{ maxWidth: 560, margin: '48px auto', padding: '0 20px' }}>
      <LockedResultsBlock
        label="Vježbe iz više ispita"
        note="Dnevni izazov, adaptivni trening, vježba po temi, greške i spremljena pitanja dolaze sa Standard planom. Ispiti s mjeračem vremena ostaju besplatni."
        upgradeHref="/pro?from=hrv-simulator&plan=standard"
        ctaLabel="Otključaj vježbe → Standard"
      />
      <button className="btn btn-g" onClick={onBack}>← Natrag</button>
    </div>
  );
}

/**
 * Predani ispiti za vježbe složene od više ispita. Besplatni plan ne dohvaća ništa.
 * `optional`: ekran ima i vlastiti popis, pa se iscrtava i bez ijednog predanog ispita.
 */
export function PracticePool({ userAccess, onBack, optional = false, children }) {
  const allowed = canSeeDiscereAnalysis(userAccess);
  const state = useLoad(allowed ? loadUnlockedExams : null, [allowed]);
  if (!allowed) return optional ? children({}) : <PracticeLocked userAccess={userAccess} onBack={onBack} />;
  if (state.status !== 'ready') return <LoadStatus state={state} onBack={onBack} label="Učitavam predane ispite…" />;
  if (!optional && !Object.keys(state.data).length) return <PracticeLocked userAccess={userAccess} onBack={onBack} />;
  return children(state.data);
}

/** Pokreće vježbu čim su predani ispiti učitani. */
export function StartPractice({ exams, onStart }) {
  useEffect(() => {
    onStart(exams);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
