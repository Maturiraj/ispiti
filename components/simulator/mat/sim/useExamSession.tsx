// @ts-nocheck
'use client';
/* 5.4 (Sim 1/4): stanje ispitne sesije izdvojeno iz sim.tsx bez promjene ponasanja.
   Ovdje zive odgovori, pozicija, vremena po zadatku, oznake i spremljeni zadaci,
   tajmer s upozorenjima, pauza i predaja ispita — zajedno sa svim set-funkcijama
   i efektima koji ih odrzavaju (tick per-question tajmera, spremanje "mat_resume").
   Sve je prepisano doslovno iz Sim-a: isti inicijalizatori, iste ovisnosti efekata
   i isti redoslijed, pa se ponasanje ne mijenja. */
import React from 'react';
import { DS, sameUser, userId } from '../core/state';
import { chk, hasAns } from '../core/grading';
import { fireConfetti } from '../core/ui';
import { __markExamSubmitted } from '../core/exams';
import { checkOne, gradedQuestions } from '../core/official';
import { MANUAL_TYPES, scoreMatExam } from '@/lib/mat-grading';
import { gradeErrorMessage, newAttemptId, submitGrade } from '@/lib/discere/grade-client';
import { GRADE_AUTO_RETRY_MAX_SEC } from '@/lib/exam-secrets/grade-policy';
import { useTimer } from './helpers';
const{useState,useEffect,useRef}=React;

export function useExamSession({exam,QSX,practice,examMode,timedPractice,resume,onDone}){
  const[cur,setCur]=useState(()=>Math.min(resume?.cur||0,QSX.length-1));
  const[answers,setAnswers]=useState(()=>resume?.answers||{});
  const[conf,setConf]=useState(()=>resume?.conf||{});
  const[flag,setFlag]=useState(()=>resume?.flag||{});
  const[bookmarks,setBookmarks]=useState(()=>{
    try{return JSON.parse(DS.get("mat_bookmarks")||"{}");}catch{return {};}
  });
  const[visited,setVisited]=useState({0:true});
  const[done,setDone]=useState(false);
  const[paused,setPaused]=useState(false);
  const[qTimes,setQTimes]=useState(()=>resume?.qTimes||{});
  const[shownAnswers,setShownAnswers]=useState({});
  const[timerAlert,setTimerAlert]=useState(null);
  const[flashRed,setFlashRed]=useState(false);
  const[errorTags,setErrorTags]=useState({});
  // Sluzbeni ispiti: ishod posluzitelja, stanje predaje i provjereni zadaci u vjezbi.
  const[graded,setGraded]=useState(null);
  const[summary,setSummary]=useState(null);     // zbroj vjezbe dok rjesenja nisu otvorena
  const[submit,setSubmit]=useState(null);       // null | {state:"sending"|"wait"|"error",...}
  const[checks,setChecks]=useState({});         // qid -> {a,ok}
  const[checkState,setCheckState]=useState(null); // null | {qid,busy} | {qid,msg}
  const attemptId=useRef(null);
  if(!attemptId.current) attemptId.current=resume?.attemptId||newAttemptId();
  const sending=useRef(false);
  // Nacrt bez oznake racuna nikad se ne predaje sam; ucenik odlucuje pripada li mu.
  const unowned=useRef(!!resume&&!resume.user);
  const retry=useRef(null);
  const answersRef=useRef(answers);
  answersRef.current=answers;
  // Per-question elapsed timer
  const[qElapsed,setQElapsed]=useState(0);
  const qElapsedRef=useRef(0);
  const qStart=useRef(Date.now());
  const timerDur=examMode||timedPractice?((resume&&resume.timerS!=null)?resume.timerS:exam.duration):null;
  // Prosječno vrijeme po zadatku na maturi: 150min/35zad ≈ 257s
  const AVG_Q_TIME=Math.round((exam.duration||9000)/Math.max(QSX.length,1));

  function toggleBookmark(qid){
    // Ispitni mod nikad ne sprema oznake: u besplatnom ispitnom modu QSX su pitanja
    // zakljucanog ispita (__EXAM_ONLY), pa bi tekst zadatka zavrsio u mat_bookmarks,
    // u cloud syncu (DISCERE_SAVE) i u korisnikovom backupu — a BookmarksScreen ga
    // ionako ne moze razrijesiti jer EXAMS[key].qs za takav ispit ostaje prazan.
    if(examMode) return;
    setBookmarks(prev=>{
      const next={...prev};
      const key=exam.key+"__"+String(qid);
      if(next[key]) delete next[key];
      else next[key]={qid,examKey:exam.key,examLabel:exam.year+"  -  "+exam.label,q:QSX.find(x=>x.id===qid)?.q?.slice(0,80)||""};
      DS.set("mat_bookmarks",JSON.stringify(next));
      return next;
    });
  }

  // Tick per-question timer svake sekunde
  useEffect(()=>{
    if(done) return;
    const iv=setInterval(()=>{
      const el=Math.round((Date.now()-qStart.current)/1000);
      qElapsedRef.current=el;
      setQElapsed(el);
    },1000);
    return ()=>clearInterval(iv);
  },[cur,done]);

  function onTimerWarn(sLeft){if(examMode||timedPractice){setTimerAlert(sLeft);setFlashRed(true);setTimeout(()=>setFlashRed(false),500);}}
  function onTimerExpire(){if((examMode||timedPractice)&&!done)finishExam(true);}
  const timer=useTimer(timerDur||0,!!(timerDur&&!done&&!paused&&!submit),onTimerExpire,onTimerWarn);
  function saveResume(patch){
    if(done||exam.season==="session"||exam.season==="random")return;
    try{DS.set("mat_resume",JSON.stringify({key:exam.key,examMode,timedPractice,practice,
      answers,cur,flag,conf,timerS:timerDur?timer.s:null,qTimes,attemptId:attemptId.current,
      user:unowned.current?undefined:userId()||undefined,ts:Date.now(),...patch}));}catch(e2){}
  }
  useEffect(()=>{ saveResume(); },[cur,answers,flag,done]);

  function recordTime(fromIdx){
    const elapsed=Math.round((Date.now()-qStart.current)/1000);
    const qid=QSX[fromIdx].id;
    setQTimes(t=>({...t,[qid]:(t[qid]||0)+elapsed}));
    qStart.current=Date.now();
  }
  function goTo(i){recordTime(cur);setCur(i);setVisited(v=>({...v,[i]:true}));if(!practice)setShownAnswers({});qStart.current=Date.now();setQElapsed(0);}
  function nextBlank(){
    for(let i=cur+1;i<QSX.length;i++){if(!hasAns(answers[QSX[i].id])){goTo(i);return;}}
    for(let i=0;i<=cur;i++){if(!hasAns(answers[QSX[i].id])){goTo(i);return;}}
  }

  function finishExam(expired){
    if(done||sending.current) return;
    if(expired===true&&unowned.current){ setSubmit({state:"confirm"}); return; }
    unowned.current=false;
    const elapsed=Math.round((Date.now()-qStart.current)/1000);
    recordTime(cur);
    const qid=QSX[cur].id;
    const times={...qTimes,[qid]:(qTimes[qid]||0)+elapsed};
    const given=answersRef.current;
    if(exam._server) sendExam(given,times);
    else complete(scoreMatExam(QSX,given,chk),QSX,given,times,null);
  }

  // Rezultat je gotov: lokalno za uvezene ispite i slozene vjezbe, inace s posluzitelja.
  function complete(result,qs,given,times,server){
    try{DS.set("mat_resume","");}catch(e2){}
    setQTimes(times);
    if(server) setGraded(server);
    setSubmit(null);
    setDone(true);
    window._playSound?.("done");
    if(result.pct===100) fireConfetti();
    if(onDone){
      setTimeout(()=>onDone({
        examKey:exam.key,
        examLabel:exam.year+"  -  "+exam.label,
        razina:exam.razina||"B",
        pct:result.pct,grade:result.grade,cor:result.cor,
        total:result.total,
        answers:given,qTimes:times,
        examMode:!!examMode,
        topic_breakdown:result.topicBreakdown,
        errorTags,qs,preview:!!exam._preview,
        ...(exam._server&&{xpGain:result.xpGain,repeated:!!(server&&server.repeated),
          serverSaved:!!server&&server.serverSaved!==false,attemptId:attemptId.current})
      }),50);
    }
  }

  // Predaja na posluzitelj. Odgovori i isti attemptId ostaju spremljeni dok ne stigne rezultat.
  async function sendExam(given,times){
    sending.current=true;
    retry.current=()=>sendExam(given,times);
    saveResume({answers:given,qTimes:times});
    setSubmit({state:"sending"});
    try{
      if(!(await sameUser())){
        setSubmit({state:"error",msg:"U pregledniku je sada prijavljen drugi račun. Prijavi se računom kojim je ispit započet. Odgovori su sačuvani."});
        return;
      }
      const server=await submitGrade("mat",{examKey:exam.key,answers:given,qTimes:times,examMode:!!examMode,
        attemptId:attemptId.current,durationSec:Math.min(86400,Object.values(times).reduce((s,t)=>s+(t||0),0))});
      // Vjezba prije prve sluzbene predaje: samo zbroj, bez povijesti i XP-a.
      if(!examMode&&server.awaitingSubmission){
        try{DS.set("mat_resume","");}catch(e2){}
        setSummary(server);setSubmit(null);setDone(true);
        return;
      }
      const qs=gradedQuestions(QSX,server);
      if(examMode) __markExamSubmitted(exam.key);
      complete({...server,topicBreakdown:scoreMatExam(qs,given,chk).topicBreakdown},qs,given,times,server);
    }catch(err){
      const wait=err&&err.status===429?err.retryAfterSec||0:0;
      // Vjezba s otvorenim rjesenjima moze se ocijeniti i bez posluzitelja.
      if(!examMode&&QSX.every(q=>q.sol)) complete(scoreMatExam(QSX,given,chk),QSX,given,times,null);
      else if(wait>0&&wait<=GRADE_AUTO_RETRY_MAX_SEC) setSubmit({state:"wait",sec:wait});
      else{
        // 4xx osim istekle prijave i cekanja ne prolazi ni ponavljanjem, pa se smije odbaciti.
        const final=err&&err.status>=400&&err.status<500&&err.status!==401&&err.status!==429;
        setSubmit({state:"error",final,msg:final&&err.message||gradeErrorMessage(err)});
      }
    }finally{ sending.current=false; }
  }
  useEffect(()=>{
    if(submit?.state!=="wait") return;
    const id=setTimeout(()=>{
      if(submit.sec>1) setSubmit({state:"wait",sec:submit.sec-1});
      else retry.current?.();
    },1000);
    return()=>clearTimeout(id);
  },[submit]);
  function discardDraft(){
    if(!window.confirm("Odbaciti spremljene odgovore? Ispit neće biti predan.")) return false;
    try{DS.set("mat_resume","");}catch(e2){}
    return true;
  }
  const canReturn=!examMode||!timerDur||timer.s>0;

  // Provjera po zadatku: trenutna uz rjesenje, a bez njega je radi posluzitelj. Prije prve
  // sluzbene predaje je nema, kao ni za tipove koje posluzitelj ne ocjenjuje.
  function canCheck(q){ return !!q.sol||!exam._server||(!exam._awaiting&&!MANUAL_TYPES.has(q.type)); }
  function checkAnswer(q,apply){
    const a=answersRef.current[q.id];
    if(!exam._server||q.sol){ apply(chk(q,a)); return; }
    if(checkState?.busy||!canCheck(q)) return;
    setCheckState({qid:q.id,busy:true});
    checkOne(exam.key,q.id,a).then(ok=>{
      setAnswers(p=>({...p,[q.id]:a}));
      setChecks(p=>({...p,[q.id]:{a,ok}}));
      setCheckState(null);
      apply(ok);
    }).catch(err=>setCheckState({qid:q.id,msg:err&&(err.status===429||err.status===400)?err.message
      :err&&err.status===401?"Sesija je istekla. Prijavi se pa pokušaj ponovno.":"Provjera nije uspjela. Pokušaj ponovno."}));
  }

  return{
    cur,answers,setAnswers,conf,setConf,flag,setFlag,bookmarks,
    done,paused,setPaused,qTimes,setShownAnswers,
    timerAlert,setTimerAlert,flashRed,errorTags,setErrorTags,
    qElapsed,timer,timerDur,AVG_Q_TIME,
    goTo,nextBlank,toggleBookmark,finishExam,
    graded,summary,checks,checkState,checkAnswer,canCheck,
    submit,canReturn,discardDraft,retrySubmit:()=>submit?.state==="confirm"?finishExam():retry.current?.(),cancelSubmit:()=>setSubmit(null),
  };
}
