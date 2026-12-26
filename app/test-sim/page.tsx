'use client';
import { useEffect, useState } from 'react';
import { notFound } from 'next/navigation';
import dynamic from 'next/dynamic';
import { fetchExam } from '@/components/simulator/mat/core/official';

const MatEngine = dynamic(() => import('@/components/simulator/MatEngine'), { ssr: false });
const KEY = '2025_ljeto_A';

export default function T() {
  if (process.env.NODE_ENV === 'production') notFound(); // samo za razvoj
  const [exam, setExam] = useState<{ qs: any[]; qImages: any } | null>(null);
  useEffect(() => { fetchExam(KEY, 'exam').then(setExam, console.error); }, []);
  return exam && <MatEngine examKey={KEY} qs={exam.qs} qImages={exam.qImages} duration={10800} server
                    onExit={() => console.log('exit')} onDone={(r: unknown) => console.log('DONE', r)} userData={{}} />;
}
