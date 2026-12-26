import { expect, it, vi } from 'vitest'
import { GET } from '@/app/api/discere/percentile/route'

function query() {
  const q = { select:()=>q, eq:()=>q, order:()=>q, limit:()=>q,
    maybeSingle:async()=>({data:{pct:20}}),
    range:async()=>({data:[...Array.from({length:10},(_,i)=>({user_id:String(i),pct:i*10})),{user_id:'0',pct:100}]}) }
  return q
}
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({from:query})}))
vi.mock('@/lib/supabase/server',()=>({createClient:()=>({
  auth:{getUser:async()=>({data:{user:{id:'2'}}})},from:query
})}))
it('percentil koristi prvu predaju i spremljeni postotak', async()=>{
  const response=await GET(new Request('https://localhost/api/discere/percentile?subject=eng&examKey=test&pct=99'))
  expect(await response.json()).toEqual({n:10,percentile:20})
})
