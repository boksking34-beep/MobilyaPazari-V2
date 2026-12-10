'use strict';
const {Pool}=require('pg');
const {initAccounts,provisionOwner}=require('./accounts');
(async()=>{
 if(!process.env.DATABASE_URL||!process.env.TOMBALAGO_OWNER_PASSWORD)throw Error('DATABASE_URL ve TOMBALAGO_OWNER_PASSWORD gerekli.');
 const pool=new Pool({connectionString:process.env.DATABASE_URL});
 try{
  await initAccounts(pool);
  const result=await provisionOwner(pool,{handle:process.env.TOMBALAGO_OWNER_HANDLE,username:process.env.TOMBALAGO_OWNER_NAME||'Yönetim',password:process.env.TOMBALAGO_OWNER_PASSWORD});
  if(!result.user)throw Error(result.error);
  console.log('Yönetim hesabı oluşturuldu; üye ID: '+result.user.public_id);
 }finally{await pool.end()}
})().catch(err=>{console.error(err.message);process.exitCode=1});
