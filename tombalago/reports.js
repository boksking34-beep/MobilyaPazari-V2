'use strict';
const {ROUND}=require('./tombala');
const DAY=86400000, ISTANBUL=3*60*60*1000, PAGE=20;
function reportWindow(period,now){
 const today=Math.floor((now+ISTANBUL)/DAY)*DAY-ISTANBUL;
 const dayOfWeek=new Date(today+ISTANBUL).getUTCDay();
 const round=Math.floor(now/ROUND);
 if(period==='round')return {since:round*ROUND,round};
 if(period==='day')return {since:today,round:null};
 if(period==='week')return {since:today-((dayOfWeek+6)%7)*DAY,round:null};
 return null;
}
async function tokenReport(db,{user,team,period,now,memberId=null,after='0',sheet=false}){
 if(!user)return {status:401,error:'Önce hesabına giriş yap.'};
 if(team&&user.role!=='admin')return {status:403,error:'Bu rapor yalnızca Yönetim için.'};
 const window=reportWindow(period,now);
 const validId=x=>/^[1-9]\d{0,18}$/.test(x)&&BigInt(x)<=9223372036854775807n;
 if(!window||(memberId!==null&&!validId(memberId))||(after!=='0'&&!validId(after)))return {status:400,error:'Rapor filtresi geçersiz.'};
 if(!team&&(sheet||memberId!==null||after!=='0'))return {status:400,error:'Üye filtresi yalnızca Yönetim raporunda kullanılabilir.'};
 const {rows}=await db.query(`
  WITH scope AS (
   SELECT id::text AS id,public_id,username FROM tombalago_users
   WHERE ${team?'public_id>$1::bigint AND ($2::bigint IS NULL OR public_id=$2::bigint)':'id=$1::uuid AND $2::bigint IS NULL'}
   ORDER BY public_id ${team&&sheet?'':'LIMIT '+(team?PAGE+1:1)}
  )
  SELECT u.public_id::text AS "memberId",u.username AS name,
   b.cards::text,b.rounds::text,b.spent::text,b.granted::text,b.older::text,
   w.won::text,r.reset::text,
   (w.won-b.spent)::text AS net, GREATEST(b.spent-w.won,0)::text AS lost
  FROM scope u
  CROSS JOIN LATERAL (
   SELECT COALESCE(sum(quantity) FILTER (WHERE bought),0) AS cards,
    count(DISTINCT round_id) FILTER (WHERE bought) AS rounds,
    COALESCE(-sum(amount) FILTER (WHERE bought),0) AS spent,
    COALESCE(sum(amount) FILTER (WHERE kind='grant' AND at_ms BETWEEN $3 AND $4),0) AS granted,
    COALESCE(sum(amount) FILTER (WHERE kind='grant' AND at_ms IS NULL),0) AS older
   FROM (
    SELECT *,
     CASE WHEN kind<>'buy' THEN false
     WHEN $5::bigint IS NOT NULL THEN round_id=$5
     ELSE COALESCE(at_ms,round_id*$6::bigint) BETWEEN $3 AND $4 END AS bought
    FROM tombalago_tokens WHERE member_id=u.id
   ) ledger
  ) b
  CROSS JOIN LATERAL (
   SELECT COALESCE(sum(amount),0) AS won FROM tombalago_prize
   WHERE winner_id=u.id AND won_at BETWEEN $3 AND $4 AND ($5::bigint IS NULL OR round_id=$5)
  ) w
  CROSS JOIN LATERAL (
   SELECT COALESCE(sum(amount),0) AS reset FROM tombalago_token_reset
   WHERE member_id=u.id AND at_ms BETWEEN $3 AND $4
  ) r ORDER BY u.public_id`,[team?after:user.id,memberId,window.since,now,window.round,ROUND]);
 const page=sheet?rows:rows.slice(0,PAGE);
 return {status:200,period,since:window.since,updatedAt:now,rows:page,next:!sheet&&rows.length>PAGE?page.at(-1).memberId:null};
}
module.exports={tokenReport,reportWindow};
