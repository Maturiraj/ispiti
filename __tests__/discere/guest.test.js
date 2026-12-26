import { it, expect, vi } from 'vitest'
import { createProgressDb, officialRow } from './_progressDb'
import { catalog, latestSummer, limited } from '@/lib/exam-secrets/summer'
import { GET } from '@/app/api/sim/[subject]/exam/[examKey]/route'
import { POST } from '@/app/api/sim/[subject]/grade/route'

// Baza s deset potvrđenih rezultata; gost je korisnik bez računa.
let user = null
let db = createProgressDb()
vi.mock('@/lib/supabase/server',()=>({createClient: async()=>({auth:{getUser:async()=>({data:{user}})},...db.client(user?.id ?? null)})}))
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>db.admin}))
/** Moguć odgovor na svaki zadatak, kakav se može odabrati u sučelju. */
const fill = qs => Object.fromEntries(qs.map(q=>[q.id,
  q.type === 'ms' ? ['A','B','C','D','E'].slice(0,q.nsel ?? 2) :
  q.items ? Object.fromEntries(q.items.map((item,i)=>[item,(q.rights ?? q.opts)[i % (q.rights ?? q.opts).length]])) : 'A']))
const row = (year,season='ljeto',level='A',verified=true) => ({year,season,level,verified,key:String(year)+season+level})
it('uzima samo zadnji potvrđeni ljetni A rok i prati novi popis',()=>{
  const rows=[row(2024),row(2025,'jesen'),row(2026,'zima'),row(2025,'ljeto','B'),row(2025,'ljeto','A',false)]
  expect(latestSummer(rows)).toBe(rows[0].key)
  expect(latestSummer([...rows,row(2026)])).toBe(row(2026).key)
  expect(latestSummer(rows.slice(1))).toBeNull()
})
it('ograničava dohvat i predaju zasebno',()=>{
  const req = new Request('https://localhost',{headers:{'x-real-ip':'unit'}})
  for(let i=0;i<10;i++) expect(limited(req,'grade',0)).toBe(false)
  expect(limited(req,'grade',1)).toBe(true)
  expect(limited(req,'exam',1)).toBe(false)
  expect(limited(req,'grade',60000)).toBe(true)
  expect(limited(req,'grade',3600000)).toBe(false)
})
it.each(['eng','soc','hrv','mat'])('gost %s rješava samo odabrani ispit bez spremanja',async subject=>{
  const rows = await catalog(subject)
  const key = latestSummer(rows)
  expect(key).toBeTruthy()
  const headers = {'x-real-ip':subject}
  const get = examKey=>GET(new Request('https://localhost/?mode=guest',{headers}),{params:{subject,examKey}})
  const post = (examKey,answers={})=>POST(new Request('https://localhost',{headers,method:'POST',
    body:JSON.stringify({examKey,answers,examMode:true,guest:true,attemptId:'guest-test'})}),{params:{subject}})
  const response = await get(key)
  expect(response.status).toBe(200)
  const exam = await response.json()
  expect(exam.qs.length).toBeGreaterThan(0)
  expect(exam.qs.every(q=> !q.sol && !q.exp && !q.steps)).toBe(true)
  // Jedan odgovor ne daje rezultat, ni kad su ostali nemogući.
  const [one,...rest] = exam.qs.filter(q=>q.type === 'mc')
  for (const answers of [{}, {[one.id]:'A'}, {[one.id]:'A',...Object.fromEntries(rest.map(q=>[q.id,'?']))}]) {
    const probe = await post(key,answers)
    expect(probe.status).toBe(422)
    expect(Object.keys(await probe.json())).toEqual(['error'])
  }
  const res = await post(key,fill(exam.qs))
  expect(res.status).toBe(200)
  const body = await res.json()
  // Ništa po zadatku: ni točno/netočno, ni službeni odgovor.
  expect(Object.keys(body).sort()).toEqual(['cor','grade','pct','total'])
  expect(body.total).toBeGreaterThan(0)
  for(const season of ['jesen','ljeto']) {
    const other = rows.find(row=>row.key!==key && row.season===season)
    expect((await get(other.key)).status).toBe(401)
    expect((await post(other.key)).status).toBe(401)
  }
})

it('gostov rezultat ne mijenja percentil, ni nakon prijave', async () => {
  const key = latestSummer(await catalog('soc'))
  const rows = Array.from({length:10},(_,i)=>officialRow({user_id:'u'+i,subject:'soc',exam_key:key,pct:i*10}))
  db = createProgressDb({rows})
  const percentile = async id => {
    vi.resetModules()
    const { GET: read } = await import('@/app/api/discere/percentile/route')
    user = {id}
    const response = await read(new Request('https://localhost/api/discere/percentile?subject=soc&pct=100&examKey='+key))
    user = null
    return response.json()
  }
  const before = await percentile('u5')
  expect(before).toEqual({n:10,percentile:50})
  const guestExam = await (await GET(new Request('https://localhost/?mode=guest',{headers:{'x-real-ip':'percentil'}}),{params:{subject:'soc',examKey:key}})).json()
  const res = await POST(new Request('https://localhost',{method:'POST',headers:{'x-real-ip':'percentil'},
    body:JSON.stringify({examKey:key,answers:fill(guestExam.qs),examMode:true,guest:true,attemptId:'guest-percentil'})}),{params:{subject:'soc'}})
  expect(res.status).toBe(200)
  expect((await res.json()).grade).toBeGreaterThan(0)
  expect(db.inserts).toHaveLength(0)
  expect(await percentile('u5')).toEqual(before)
  expect(await percentile('novi-racun')).toEqual({n:10,percentile:null})
})

it('istekla sesija nije gost: odgovor je 401, bez ocjene i rješenja', async () => {
  const key = latestSummer(await catalog('soc'))
  const params = {subject:'soc',examKey:key}
  for (const query of ['','?mode=exam','?mode=practice']) {
    expect((await GET(new Request('https://localhost/'+query),{params})).status).toBe(401)
  }
  const res = await POST(new Request('https://localhost',{method:'POST',
    body:JSON.stringify({examKey:key,answers:{},examMode:true,attemptId:'istekla-sesija'})}),{params})
  expect(res.status).toBe(401)
  expect(await res.json()).not.toHaveProperty('officialAnswers')
})

it.each(['hrv','mat'])('gost %s dobiva istu ocjenu kao prijavljeni učenik', async subject => {
  const { getAdapter } = await import('@/lib/exam-secrets/registry')
  const key = latestSummer(await catalog(subject))
  const adapter = getAdapter(subject)
  const { qs, meta } = await adapter.loadPublic(key)
  const answers = fill(qs)
  const {pct,grade,cor,total} = await adapter.score(qs, await adapter.loadSecrets(key), answers, meta)
  const res = await POST(new Request('https://localhost',{method:'POST',headers:{'x-real-ip':'ista-'+subject},
    body:JSON.stringify({examKey:key,answers,examMode:true,guest:true,attemptId:'guest-ista-1'})}),{params:{subject}})
  expect(await res.json()).toEqual({pct,grade,cor,total})
})
