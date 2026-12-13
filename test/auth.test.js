const {test}=require('node:test');
const assert=require('node:assert/strict');
const bcrypt=require('bcryptjs');
const {createAuth,hash,sameOrigin}=require('../lib/auth');
function harness(){
  const users=[],sessions=[],attempts=new Map();
  const prisma={user:{count:async()=>users.length,findUnique:async({where})=>users.find(u=>u.email===where.email),create:async({data})=>{const user={id:'owner-test',...data};users.push(user);return user;}},
    session:{create:async({data})=>sessions.push(data),findUnique:async({where})=>{const s=sessions.find(s=>s.tokenHash===where.tokenHash);return s?{...s,user:users.find(u=>u.id===s.userId)}:null;},deleteMany:async({where})=>{const i=sessions.findIndex(s=>s.tokenHash===where.tokenHash);if(i>=0)sessions.splice(i,1);}},
    loginAttempt:{findUnique:async({where})=>attempts.get(where.id),deleteMany:async({where})=>attempts.delete(where.id),upsert:async({where,create,update})=>{const a=attempts.get(where.id);attempts.set(where.id,a?{...a,...update,failures:typeof update.failures==='object'?a.failures+1:update.failures}:create);}}};
  const repository={prisma,workspaceId:'focus-honey',ensure:async()=>{}};
  const req={headers:{host:'example.test',origin:'https://example.test','x-forwarded-proto':'https'},socket:{remoteAddress:'127.0.0.1'}},headers={};
  const res={setHeader:(key,value)=>headers[key]=value};return {auth:createAuth(repository,true),users,sessions,req,res,headers};
}
test('one-time owner setup hashes credentials, issues a protected cookie and cannot be reused',async()=>{
  const oldEmail=process.env.ADMIN_EMAIL,oldHash=process.env.BOOTSTRAP_TOKEN_HASH;
  process.env.ADMIN_EMAIL='owner@example.test';process.env.BOOTSTRAP_TOKEN_HASH=hash('test-only-setup-token');
  try{const h=harness();await assert.rejects(h.auth.handle(h.req,h.res,'/api/auth/setup',{token:'wrong',password:'A test password 123'}));
    const result=await h.auth.handle(h.req,h.res,'/api/auth/setup',{token:'test-only-setup-token',password:'A test password 123',name:'Owner'});
    assert.equal(result.user.role,'OWNER');assert.notEqual(h.users[0].passwordHash,'A test password 123');assert.equal(await bcrypt.compare('A test password 123',h.users[0].passwordHash),true);
    assert.match(h.headers['Set-Cookie'],/HttpOnly/);assert.match(h.headers['Set-Cookie'],/SameSite=Strict/);assert.match(h.headers['Set-Cookie'],/Secure/);
    h.req.headers.cookie=h.headers['Set-Cookie'].split(';')[0];assert.equal((await h.auth.session(h.req)).email,'owner@example.test');
    await assert.rejects(h.auth.handle(h.req,h.res,'/api/auth/setup',{token:'test-only-setup-token',password:'Another test password'}),e=>e.status===409);
    await h.auth.handle(h.req,h.res,'/api/auth/logout',{});assert.equal(await h.auth.session(h.req),null);
  }finally{if(oldEmail===undefined)delete process.env.ADMIN_EMAIL;else process.env.ADMIN_EMAIL=oldEmail;if(oldHash===undefined)delete process.env.BOOTSTRAP_TOKEN_HASH;else process.env.BOOTSTRAP_TOKEN_HASH=oldHash;}
});
test('cross-origin writes and repeated failed logins are rejected',async()=>{
  assert.throws(()=>sameOrigin({headers:{host:'example.test',origin:'https://attacker.test'}}),e=>e.status===403);
  const h=harness();for(let n=0;n<8;n++)await assert.rejects(h.auth.handle(h.req,h.res,'/api/auth/login',{email:'missing@example.test',password:'wrong'}),e=>e.status===401);
  await assert.rejects(h.auth.handle(h.req,h.res,'/api/auth/login',{email:'missing@example.test',password:'wrong'}),e=>e.status===429);
});
