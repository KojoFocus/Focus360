const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),vm=require('node:vm');
const {IDBFactory}=require('fake-indexeddb');
const S=require('../lib/state'),{execute}=require('../lib/commands');
const {createFileRepository}=require('../lib/repository'),{createServer}=require('../server');
const {createStore}=require('../public/offline-store'),{createEngine}=require('../public/offline-core');
const user={id:'local-owner',name:'Focus Honey owner',email:'local@focushoney',role:'OWNER'};
async function harness(t){
  fs.mkdirSync('tmp',{recursive:true});const folder=fs.mkdtempSync(path.resolve('tmp/offline-test-')),file=path.join(folder,'business.json');
  const fixture=S.empty();fixture.customers=[{id:'c1',name:'Existing customer',phone:'0200000000',stage:'Customer'}];fixture.suppliers=[{id:'sup1',name:'Supplier'}];
  fixture.batches=[{id:'b1',supplierId:'sup1',status:'Approved',qty:1,remaining:0,cost:10,date:'2026-12-01'}];fixture.moves=[{id:'lot1',batch:'b1',product:0,qty:2,remaining:2,status:'Available',date:'2026-12-01'}];S.reconcile(fixture);fs.writeFileSync(file,JSON.stringify(fixture));
  const repo=createFileRepository(file),server=createServer({dataFile:file,auth:false});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
  const indexedDB=new IDBFactory(),stores=[];let online=true,loseAck=false,auth=user,clock=Date.now();
  async function network(url,options){if(!online)throw Error('Offline');if(url==='/api/auth/me')return Response.json({user:auth});const response=await fetch(base+url,options);if(loseAck&&url==='/api/commands'&&response.ok){loseAck=false;await response.json();throw Error('Acknowledgement lost');}return response;}
  function client(options={}){const store=createStore({indexedDB,locks:null,name:'test-workspace'});stores.push(store);return createEngine({store,fetch:network,now:()=>clock,...options});}
  const engine=client();await engine.connect(user,await repo.read());
  t.after(async()=>{for(const store of stores)await store.close();await new Promise(r=>server.close(r));fs.unlinkSync(file);fs.rmdirSync(folder);});
  return {engine,repo,client,user,network,setOnline:value=>{online=value},loseAck:()=>{loseAck=true},setAuth:value=>{auth=value},advance:ms=>{clock+=ms},async cloud(action,payload){const db=await repo.read();return repo.command({action,payload,version:db._version,requestId:crypto.randomUUID()},user,execute);}};
}
const sale=(customer='c1',qty=1)=>({values:{customer,date:'2026-12-02',status:'Confirmed',items:[{product:0,qty,price:70}],discount:0,delivery:0,paid:0,method:'Cash'}});
test('saving on the phone never waits for a slow background network read',async t=>{
  const h=await harness(t);let release,started;const gate=new Promise(r=>{release=r}),waiting=new Promise(r=>{started=r});
  const slow=h.client({fetch:async(url,options)=>{if(url==='/api/data'){started();await gate;}return h.network(url,options);}}),sync=slow.sync();await waiting;
  const save=h.engine.enqueue('expense.create',{values:{name:'Save during sync',amount:4,date:'2026-12-01'}});
  try{const result=await Promise.race([save,new Promise(r=>setTimeout(()=>r('blocked'),200))]);assert.notEqual(result,'blocked','A background sync is blocking local Save');}
  finally{release();await sync;await save;}
  assert.equal((await h.engine.raw()).queue.length,1,'The late network snapshot must preserve the newly saved entry');
});
test('a stalled JSON body times out without holding the local save lock',async t=>{
  const h=await harness(t);let started;const waiting=new Promise(r=>{started=r});
  const stalled=h.client({timeoutMs:80,fetch:async()=>({ok:true,status:200,json:()=>{started();return new Promise(()=>{});}})});
  const sync=stalled.sync();await waiting;const saved=await h.engine.enqueue('expense.create',{values:{name:'Saved despite stalled radio',amount:5,date:'2026-12-01'}});
  assert.ok(saved.result.id);assert.equal((await sync).status,'offline');assert.equal((await h.engine.raw()).queue.length,1);
});
test('Web Lock contention times out without running a late save callback',async()=>{
  let wrote=false;const locks={request:(_name,options)=>new Promise((_,reject)=>{options.signal.addEventListener('abort',()=>reject(Object.assign(Error('Aborted'),{name:'AbortError'})),{once:true});})};
  const store=createStore({indexedDB:new IDBFactory(),locks,lockWaitMs:20,name:'blocked-writer'});
  try{await assert.rejects(store.withLock(async()=>{wrote=true;}),/Keep this form open/);assert.equal(wrote,false);}finally{await store.close();}
});
test('an already running Web Lock sync returns busy without queuing another sync',async()=>{
  let ran=false;const locks={request:async(name,options,callback)=>{assert.match(name,/-sync$/);assert.equal(options.ifAvailable,true);return callback(null);}};
  const store=createStore({indexedDB:new IDBFactory(),locks,name:'busy-sync'});try{assert.equal((await store.withSyncLock(()=>{ran=true;})).status,'busy');assert.equal(ran,false);}finally{await store.close();}
});
test('acknowledging an in-flight entry preserves and remaps a newly queued dependent order',async t=>{
  const h=await harness(t);const customer=await h.engine.enqueue('customer.save',{values:{name:'Concurrent customer',phone:'0200000009'}});let release,started;
  const gate=new Promise(r=>{release=r}),waiting=new Promise(r=>{started=r});let first=true;
  const slow=h.client({fetch:async(url,options)=>{const response=await h.network(url,options);if(url==='/api/commands'&&first){first=false;started();await gate;}return response;}});
  const sync=slow.sync();await waiting;await h.engine.enqueue('sale.create',sale(customer.result.customerId));release();assert.equal((await sync).status,'synced');
  const cloud=await h.repo.read();assert.equal(cloud.sales.length,1);assert.equal(cloud.sales[0].customer,cloud.customers.find(c=>c.name==='Concurrent customer').id);assert.equal((await h.engine.raw()).queue.length,0);
});
test('offline records survive a new client and dependent customer/order/payment IDs map on sync',async t=>{
  const h=await harness(t);h.setOnline(false);
  const contact=await h.engine.enqueue('enquiry.create',{values:{name:'New caller',phone:'0200000001',source:'Referral',sourceDetails:'Ama',honeyUse:'Tea and baking',channel:'Call',date:'2026-12-01',notes:'Needs honey',followUpDate:'2026-12-03'}});
  const order=await h.engine.enqueue('sale.create',sale(contact.result.customerId));
  await h.engine.enqueue('payment.record',{id:order.result.id,values:{amount:30,date:'2026-12-02',method:'Cash'}});
  const local=await h.client().view();assert.equal(local.state.queue.length,3);assert.equal(local.data.sales[0].paid,30);assert.equal(local.data.products[0].stock,1);assert.match(local.data.sales[0].id,/^local-/);assert.equal((await h.repo.read()).sales.length,0);
  assert.equal(local.data.customers.find(c=>c.name==='New caller').honeyUse,'Tea and baking');
  h.setOnline(true);assert.equal((await h.engine.sync()).status,'synced');
  const cloud=await h.repo.read();assert.equal(cloud.sales.length,1);assert.equal(cloud.sales[0].customer,cloud.customers.find(c=>c.name==='New caller').id);assert.equal(cloud.payments[0].sale,cloud.sales[0].id);assert.equal(cloud.sales[0].paid,30);assert.equal(cloud.followUps[0].customer,cloud.sales[0].customer);assert.equal((await h.engine.view()).state.queue.length,0);
  assert.equal(cloud.customers.find(c=>c.name==='New caller').honeyUse,'Tea and baking');assert.equal(cloud.customers.find(c=>c.name==='New caller').sourceDetails,'Ama');assert.equal(cloud.interactions[0].channel,'Call');
});
test('a lost acknowledgement retries the same request and never creates a duplicate payment',async t=>{
  const h=await harness(t),order=await h.cloud('sale.create',sale());await h.engine.connect(user,order.data);
  await h.engine.enqueue('payment.record',{id:order.result.id,values:{amount:25,date:'2026-12-02',method:'Cash'}});h.loseAck();assert.equal((await h.engine.sync()).status,'offline');assert.equal((await h.repo.read()).payments.length,1);assert.equal((await h.engine.raw()).queue[0].attempted,true);
  await assert.rejects(h.engine.discard((await h.engine.raw()).queue[0].requestId),/Reconnect and sync/);
  assert.equal((await h.client().sync()).status,'synced');assert.equal((await h.repo.read()).payments.length,1);assert.equal((await h.engine.raw()).queue.length,0);
});

test('combined customer and order creation maps both IDs offline, including payment and mistaken-order deletion',async t=>{
  const h=await harness(t);h.setOnline(false);
  const created=await h.engine.enqueue('sale.create',{values:{...sale().values,customer:'__new__',newCustomer:{name:'Inline customer',phone:'0540000009'},map:'WhatsApp location: https://maps.app.goo.gl/preview'}});
  assert.match(created.result.customerId,/^local-/);assert.match(created.result.id,/^local-/);
  await h.engine.enqueue('payment.record',{id:created.result.id,values:{amount:10,date:'2026-12-02',method:'Cash'}});
  h.setOnline(true);assert.equal((await h.engine.sync()).status,'synced');let cloud=await h.repo.read();assert.equal(cloud.customers.length,2);assert.equal(cloud.sales[0].customer,cloud.customers[1].id);assert.equal(cloud.payments[0].sale,cloud.sales[0].id);assert.equal(cloud.sales[0].deliveryTracking.map,'https://maps.app.goo.gl/preview');
  h.setOnline(false);const trial=await h.engine.enqueue('sale.create',sale('c1'));
  await h.engine.enqueue('sale.delete',{id:trial.result.id});assert.equal((await h.engine.view()).data.products[0].stock,1);
  h.setOnline(true);assert.equal((await h.engine.sync()).status,'synced');cloud=await h.repo.read();assert.equal(cloud.sales.length,1);assert.equal(cloud.products[0].stock,1);assert.equal(cloud.audit[0].action,'sale.delete');
});

test('a shared location assigned offline follows a temporary order ID through sync',async t=>{
  const h=await harness(t);h.setOnline(false);
  const created=await h.engine.enqueue('sale.create',{values:{...sale().values,status:'Draft'}});
  await h.engine.enqueue('location.assign',{target:'order',id:created.result.id,values:{map:'geo:5.6,-0.2'}});
  assert.equal((await h.engine.view()).data.sales[0].status,'Draft');h.setOnline(true);assert.equal((await h.engine.sync()).status,'synced');
  const cloud=await h.repo.read();assert.equal(cloud.sales.length,1);assert.equal(cloud.sales[0].status,'Draft');assert.equal(cloud.products[0].stock,2);assert.match(cloud.sales[0].deliveryTracking.map,/query=5.6%2C-0.2/);
});
test('forms opened with a temporary ID can still save after the parent entry syncs',async t=>{
  const h=await harness(t),contact=await h.engine.enqueue('customer.save',{values:{name:'New phone customer',phone:'0200000003'}});
  const localId=contact.result.customerId;await h.engine.sync();assert.ok((await h.engine.raw()).aliases[localId]);
  await h.engine.enqueue('sale.create',sale(localId));await h.engine.sync();assert.equal((await h.repo.read()).sales[0].customer,(await h.repo.read()).customers.find(c=>c.name==='New phone customer').id);
});
test('cross-device conflicts stay queued until explicitly reviewed',async t=>{
  const h=await harness(t);await h.engine.enqueue('expense.create',{values:{name:'Phone expense',amount:20,date:'2026-12-01'}});await h.cloud('expense.create',{values:{name:'Other device',amount:5,date:'2026-12-01'}});
  assert.equal((await h.engine.sync()).status,'conflict');let state=await h.engine.raw();assert.equal(state.queue.length,1);assert.equal(state.queue[0].attempted,false);assert.equal((await h.repo.read()).expenses.length,1);
  await assert.rejects(h.engine.enqueue('expense.create',{values:{name:'More',amount:2,date:'2026-12-01'}}),/Review/);
  await h.engine.review(state.queue[0].requestId);assert.equal((await h.engine.sync()).status,'synced');assert.equal((await h.repo.read()).expenses.length,2);
});
test('reviewing a stale offline order cannot oversell stock or bypass server rules',async t=>{
  const h=await harness(t);await h.engine.enqueue('sale.create',sale('c1',2));await h.cloud('sale.create',sale('c1',2));assert.equal((await h.engine.sync()).status,'conflict');
  await h.engine.review((await h.engine.raw()).queue[0].requestId);assert.equal((await h.engine.sync()).status,'rejected');assert.match((await h.engine.raw()).queue[0].error,/Insufficient/);assert.equal((await h.repo.read()).sales.length,1);assert.equal((await h.repo.read()).products[0].stock,0);
});
test('two client stores serialize writes and sync without losing or duplicating entries',async t=>{
  const h=await harness(t),second=h.client();await Promise.all([h.engine.enqueue('expense.create',{values:{name:'One',amount:1,date:'2026-12-01'}}),second.enqueue('expense.create',{values:{name:'Two',amount:2,date:'2026-12-01'}})]);
  assert.deepEqual((await h.engine.raw()).queue.map(e=>e.version),[0,1]);await Promise.all([h.engine.sync(),second.sync()]);assert.equal((await h.repo.read()).expenses.length,2);assert.equal((await h.engine.raw()).queue.length,0);
});
test('expired offline access and different accounts preserve pending data and require sign-in',async t=>{
  const h=await harness(t);await h.engine.enqueue('expense.create',{values:{name:'Keep me',amount:1,date:'2026-12-01'}});h.advance(8*86400000);await assert.rejects(h.engine.view(),/Connect and sign in/);assert.equal((await h.engine.raw()).queue.length,1);
  const other={...user,id:'other',email:'other@example.test'};await assert.rejects(h.engine.connect(other,await h.repo.read()),/different account/);h.setAuth(null);assert.equal((await h.engine.sync()).status,'auth');await assert.rejects(h.engine.view(),/sign in/);
  h.setAuth(user);await h.engine.connect(user,await h.repo.read());assert.equal((await h.engine.sync()).status,'synced');assert.equal((await h.repo.read()).expenses.length,1);
});
test('discard removes dependent local entries and sign-out clears only a resolved workspace',async t=>{
  const h=await harness(t);const contact=await h.engine.enqueue('customer.save',{values:{name:'Discard contact',phone:'0200000002'}});await h.engine.enqueue('sale.create',sale(contact.result.customerId));
  await assert.rejects(h.engine.clear(),/pending/);await h.engine.discard((await h.engine.raw()).queue[0].requestId);assert.equal((await h.engine.view()).data.customers.length,1);assert.equal((await h.repo.read()).sales.length,0);await h.engine.clear();assert.equal(await h.engine.view(),null);
});
test('storage failure never reports an unsaved entry as queued',async t=>{
  const h=await harness(t),state=await h.engine.raw();const failing=createEngine({store:{read:async()=>structuredClone(state),withLock:fn=>fn(),write:async()=>{throw Error('Storage quota exceeded')}},fetch:h.network});
  await assert.rejects(failing.enqueue('expense.create',{values:{name:'Not saved',amount:3,date:'2026-12-01'}}),/quota/);assert.equal((await h.engine.raw()).queue.length,0);assert.equal((await h.repo.read()).expenses.length,0);
});
test('failed multi-product projection does not partially reserve local stock',async()=>{
  const {applyLocal}=require('../public/offline-core'),data=S.empty();data.customers=[{id:'c1',name:'Customer',phone:'0200000000'}];data.batches=[{id:'b',status:'Approved',qty:1,remaining:0,cost:0,date:'2026-12-01'}];data.moves=[{id:'lot',batch:'b',product:0,qty:2,remaining:2,status:'Available',date:'2026-12-01'}];S.reconcile(data);const before=structuredClone(data);
  const payload=sale();payload.values.items.push({product:1,qty:1,price:170});await assert.rejects(applyLocal(data,{action:'sale.create',payload,requestId:crypto.randomUUID()},user),/Insufficient/);assert.deepEqual(data,before);
});
test('browser domain modules execute without CommonJS and share server validation',async()=>{
  const context=vm.createContext({crypto,structuredClone,console});for(const file of ['public/business.js','public/crm.js','lib/errors.js','lib/state.js','lib/commands.js','public/offline-core.js'])vm.runInContext(fs.readFileSync(file,'utf8'),context);
  assert.ok(context.FocusOffline);const data=context.FocusState.empty();await assert.rejects(context.FocusCommands.execute(data,'expense.create',{values:{name:'Invalid',amount:-1,date:'2026-12-01'}},user),/valid/);
});
test('service worker caches only public shell files and never intercepts API or mutations',async()=>{
  const handlers={},cached=[],context=vm.createContext({importScripts(){},URL,fetch:async()=>new Response('network'),caches:{open:async()=>({addAll:async list=>cached.push(...list)}),match:async()=>new Response('shell')},self:{location:{origin:'https://app.test'},addEventListener:(name,fn)=>{handlers[name]=fn}}});
  vm.runInContext(fs.readFileSync('lib/service-worker.js','utf8'),context);let pending;handlers.install({waitUntil:p=>{pending=p;}});await pending;assert.ok(cached.includes('/'));assert.ok(!cached.some(url=>url.startsWith('/api')));
  for(const request of [{url:'https://app.test/api/data',method:'GET'},{url:'https://app.test/api/commands',method:'POST'},{url:'https://other.test/app.js',method:'GET'}]){let intercepted=false;handlers.fetch({request,respondWith(){intercepted=true;}});assert.equal(intercepted,false);}
  let response;handlers.fetch({request:{url:'https://app.test/',method:'GET'},respondWith:p=>{response=p;}});assert.equal(await(await response).text(),'shell');
});
