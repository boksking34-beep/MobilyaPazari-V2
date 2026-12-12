import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';

const json = (res, code, data) => {
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex, nofollow'
  });
  res.end(JSON.stringify(data));
};

const same = (present, expected) => {
  if (typeof present !== 'string' || typeof expected !== 'string' || expected.length < 32) return false;
  const a=Buffer.from(present), b=Buffer.from('Bearer '+expected);
  return a.length===b.length && timingSafeEqual(a,b);
};
const ids = (xs, max) => Array.isArray(xs) && xs.length > 0 && xs.length <= max &&
  xs.every(n=>Number.isSafeInteger(n) && n > 0) && new Set(xs).size===xs.length;
const countries=new Set([51,57,59,75,139,150]);
const marketTypes=[0,1,2,3,4,5,6,7,8,9,10,11,21,22,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,62,63,66];
function bodyFor(x) {
  if (!x || typeof x !== 'object') return null;
  if (x.scope==='leagues' && ids(x.tournament_ids,6) && x.tournament_ids.every(id=>countries.has(id)))
    return {scope:'leagues',tournament_ids:x.tournament_ids,prematch:true,inplay:true};
  if (x.scope==='matches' && ids(x.league_ids,8)){
    if(x.board_prematch===1) return x.league_ids.length===1&&x.league_ids[0]===963?{scope:'matches',league_ids:x.league_ids,prematch:true,inplay:false}:null;
    return {scope:'matches',league_ids:x.league_ids,prematch:false,inplay:true};
  }
  if (x.scope==='odds' && ids(x.match_ids,25)){
    if(x.board_prematch===1)return x.match_ids.length<=8?{scope:'odds',match_ids:x.match_ids,odd_period_ids:[1],odd_type_ids:[2,3,4,5,6,7,8,9,10,11],prematch:true,inplay:false}:null;
    return {scope:'odds',match_ids:x.match_ids,odd_period_ids:x.market_catalog===1?[0,1,6]:[1],odd_type_ids:x.market_catalog===1?marketTypes:[2,3,4],prematch:false,inplay:true};
  }
  return null;
}
let windowAt=0, count=0;
export function server(env=process.env, requestUpstream=fetch) {
  return http.createServer({requestTimeout:10000,headersTimeout:6000},async (req,res)=>{
    if(req.method==='GET'&&req.url==='/health')return json(res,200,{status:'ok',sourceConfigured:Boolean(env.ODDFEEDS_API_KEY),bridgeConfigured:Boolean(env.XMAC_BRIDGE_TOKEN)});
    if(req.method!=='POST'||req.url!=='/internal/feed')return json(res,404,{status:'not_found'});
    if(!same(req.headers.authorization,env.XMAC_BRIDGE_TOKEN))return json(res,401,{status:'unauthorized'});
    if(!env.ODDFEEDS_API_KEY)return json(res,503,{status:'pending'});
    if(!String(req.headers['content-type']).startsWith('application/json'))return json(res,415,{status:'invalid'});
    try {
      const parts=[];let size=0;
      for await(const chunk of req){size+=chunk.length;if(size>4096){json(res,413,{status:'invalid'});return;}parts.push(chunk);}
      let payload;
      try{payload=bodyFor(JSON.parse(Buffer.concat(parts).toString('utf8')));}catch{}
      if(!payload)return json(res,400,{status:'invalid'});
      const now=Date.now();
      if(now-windowAt>=60000){windowAt=now;count=0;}
      if(count>=8)return json(res,429,{status:'limited'});
      count++;
      const reply=await requestUpstream('https://oddfeeds.com/api/v1/feeds',{
        method:'POST',redirect:'error',headers:{authorization:'Bearer '+env.ODDFEEDS_API_KEY,'content-type':'application/json'},
        body:JSON.stringify(payload),signal:AbortSignal.timeout(7000)
      });
      if(!reply.ok)return json(res,reply.status===429?429:502,{status:'upstream_unavailable'});
      const data=await reply.json();
      if(data?.status!=='ok')return json(res,502,{status:'upstream_unavailable'});
      const feedName=payload.prematch&&!payload.inplay?'prematch':'inplay';
      const output=payload.scope==='odds'&&Array.isArray(data.data?.[feedName])?{[feedName]:data.data[feedName].slice(0,65000).map(o=>({active:o.active,match_id:o.match_id,period_id:o.period_id,type_id:o.type_id,order:o.order,back_lay_id:o.back_lay_id,hc:o.hc,hc_as_draw:o.hc_as_draw,price:o.price,datetime:o.datetime,bookmaker:{id:o.bookmaker?.id,name:o.bookmaker?.name}}))}:data.data;
      return json(res,200,{status:'ok',data:output});
    }catch{return json(res,502,{status:'upstream_unavailable'});}
  });
}
if(process.argv[1] && import.meta.url===new URL(process.argv[1],'file://').href)
  server().listen(Number(process.env.PORT||3030),'0.0.0.0');

