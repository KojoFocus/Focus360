const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const S=require('../lib/state'),CRM=require('../public/crm');
const {createFileRepository}=require('../lib/repository');
const {execute}=require('../lib/commands');
const {createServer}=require('../server');
const actor={email:'owner@example.test',name:'Test owner',role:'OWNER'};
function fixture(){const db=S.empty();db.customers.push({id:'c1',name:'Customer One',phone:'0200000000',interval:30,stage:'Customer'});db.suppliers.push({id:'sup1',name:'Honey supplier'});return db;}
async function harness(t){fs.mkdirSync('tmp',{recursive:true});const folder=fs.mkdtempSync(path.resolve('tmp/operation-test-')),file=path.join(folder,'business.json');fs.writeFileSync(file,JSON.stringify(fixture()));t.after(()=>{fs.unlinkSync(file);fs.rmdirSync(folder)});const repo=createFileRepository(file);return {repo,file,async command(action,payload,options={}){const state=await repo.read();return repo.command({action,payload,version:options.version??state._version,requestId:options.requestId||crypto.randomUUID()},actor,execute);}};}
async function approvedStock(h){
  const received=await h.command('batch.receive',{values:{supplierId:'sup1',qty:10,cost:200,date:'2026-12-01'}});const batch=received.result.id;
  await h.command('batch.inspect',{id:batch,values:{inspector:'Tester',date:'2026-12-01',scale:'Honey moisture %',reading:18,aroma:'Acceptable',foreign:'Absent',ferment:'Absent',status:'Approved'}});
  await h.command('stock.package',{values:{batch,product:0,qty:10,date:'2026-12-01'}});
  return batch;
}
const order=(overrides={})=>({customer:'c1',date:'2026-12-02',items:[{product:0,qty:2,price:70}],discount:0,delivery:10,paid:0,method:'Cash',status:'Confirmed',...overrides});
test('stale sessions cannot overwrite updates, and duplicate requests do not duplicate records',async t=>{
  const h=await harness(t),requestId=crypto.randomUUID(),payload={values:{name:'Packaging',amount:20,date:'2026-12-01'}};
  await h.command('expense.create',payload,{version:0,requestId});
  const replay=await h.command('expense.create',payload,{version:0,requestId});assert.equal(replay.replayed,true);
  await assert.rejects(h.command('expense.create',{values:{name:'Other',amount:30,date:'2026-12-01'}},{version:0}),e=>e.status===409);
  assert.equal((await h.repo.read()).expenses.length,1);assert.equal((await h.repo.read())._version,1);
});
test('invalid prices, quantities, totals and expense amounts leave no partial changes',async t=>{
  const h=await harness(t);const before=fs.readFileSync(h.file,'utf8');
  for(const values of [order({items:[{product:0,qty:-1,price:70}]}),order({discount:-2}),order({delivery:-1}),order({discount:500}),order({paid:-1}),order({items:[{product:0,qty:1,price:NaN}]})])await assert.rejects(h.command('sale.create',{values}));
  await assert.rejects(h.command('expense.create',{values:{name:'Bad expense',amount:-4,date:'2026-12-01'}}));assert.equal(fs.readFileSync(h.file,'utf8'),before);
});
test('confirmed orders reserve stock once, prevent overselling and release reservations on cancellation',async t=>{
  const h=await harness(t);await approvedStock(h);
  const created=await h.command('sale.create',{values:order()}),id=created.result.id;
  assert.equal(created.data.products[0].stock,8);
  await assert.rejects(h.command('sale.create',{values:order({items:[{product:0,qty:9,price:70}]})}),/Insufficient/);
  await h.command('sale.cancel',{id,values:{reason:'Customer changed their mind'}});
  assert.equal((await h.repo.read()).products[0].stock,10);
  await assert.rejects(h.command('sale.cancel',{id,values:{reason:'Again'}}));
});
test('QC failures cannot be approved; holds block packaged stock and already reserved orders',async t=>{
  const h=await harness(t),batch=await approvedStock(h);
  const id=(await h.command('sale.create',{values:order()})).result.id;
  await h.command('batch.hold',{id:batch,values:{reason:'Investigate new lab result'}});
  assert.equal((await h.repo.read()).products[0].stock,0);
  await assert.rejects(h.command('delivery.update',{id,values:{riderName:'Rider',riderContact:'0200000000',leftAt:'2026-12-02T09:00:00Z'}}),/quality hold/);
  await assert.rejects(h.command('sale.create',{values:order()}),/Insufficient/);
  await assert.rejects(h.command('batch.inspect',{id:batch,values:{inspector:'Tester',date:'2026-12-02',scale:'Honey moisture %',reading:25,aroma:'Acceptable',foreign:'Absent',ferment:'Absent',status:'Approved'}}),/cannot be approved/);
  const data=await h.repo.read();assert.equal(data.inspections.length,2);assert.equal(data.batches[0].status,'On hold');
});
test('payment receipts stay individual and dated; refunds cannot exceed paid amounts',async t=>{
  const h=await harness(t);await approvedStock(h);const id=(await h.command('sale.create',{values:order()})).result.id;
  const first=await h.command('payment.record',{id,values:{amount:50,method:'Cash',date:'2026-12-02'}});
  const second=await h.command('payment.record',{id,values:{amount:40,method:'Mobile Money',date:'2026-12-03'}});
  const p=second.data.payments.find(p=>p.id===first.result.id);assert.equal(p.amount,50);assert.equal(p.date,'2026-12-02');assert.equal(p.balanceAfter,100);assert.equal(second.data.sales[0].paid,90);
  await assert.rejects(h.command('payment.refund',{id,values:{amount:100,method:'Cash',date:'2026-12-03',notes:'Too much'}}));
  await h.command('payment.refund',{id,values:{amount:90,method:'Cash',date:'2026-12-03',notes:'Cancelled before dispatch'}});
  await h.command('sale.cancel',{id,values:{reason:'Refunded and cancelled'}});
  assert.equal((await h.repo.read()).sales[0].paid,0);
});
test('returned stock is quarantined until a recorded release and cannot inflate stock twice',async t=>{
  const h=await harness(t);await approvedStock(h);const id=(await h.command('sale.create',{values:order()})).result.id;
  await h.command('delivery.update',{id,values:{riderName:'Rider',riderContact:'0200000000',leftAt:'2026-12-02T09:00:00Z',arrivedAt:'2026-12-02T09:30:00Z'}});
  await h.command('sale.return',{id,values:{reason:'Unopened containers returned'}});let db=await h.repo.read();assert.equal(db.products[0].stock,8);const lot=db.moves.find(l=>l.status==='Quarantined');assert.equal(lot.remaining,2);
  await assert.rejects(h.command('sale.return',{id,values:{reason:'Again'}}));
  await h.command('stock.releaseReturn',{id:lot.id,values:{reason:'Seals intact, containers inspected and accepted'}});db=await h.repo.read();assert.equal(db.products[0].stock,10);
  await assert.rejects(h.command('stock.releaseReturn',{id:lot.id,values:{reason:'Again'}}));
});
test('retention suggestions respect open orders, recent contact and future follow-ups',()=>{
  const db=fixture(),c=db.customers[0];db.sales=[{id:'s',customer:c.id,status:'Delivered',date:'2026-10-01',qty:1,total:70,paid:70,litres:.5,name:'500 ml'}];
  assert.equal(CRM.metrics(db,c,'2026-12-01').refillDue,true);
  db.interactions.push({customer:c.id,date:'2026-11-29',direction:'Outbound'});assert.equal(CRM.metrics(db,c,'2026-12-01').refillDue,false);
  db.interactions=[];db.followUps.push({customer:c.id,dueDate:'2026-12-05',status:'Open'});assert.equal(CRM.metrics(db,c,'2026-12-01').refillDue,false);
});
test('HTTP commands enforce auth and reject the legacy overwrite endpoint',async t=>{
  const h=await harness(t),server=createServer({dataFile:h.file,auth:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));const base='http://127.0.0.1:'+server.address().port;
  assert.equal((await fetch(base+'/api/data')).status,401);assert.equal((await fetch(base+'/api/crm/customers.csv')).status,401);assert.equal((await fetch(base+'/api/commands',{method:'POST',body:'{}'})).status,401);
});

test('an order creates a customer atomically, reuses an equivalent phone and preserves WhatsApp location',async t=>{
  const h=await harness(t);await approvedStock(h);
  const values=order({customer:'__new__',newCustomer:{name:'New customer',phone:'0540000001',map:'My location: https://maps.app.goo.gl/example'},map:'My location: https://maps.app.goo.gl/example',location:'Spintex'});
  const first=await h.command('sale.create',{values});
  assert.equal(first.data.customers.length,2);assert.equal(first.data.sales[0].customer,first.result.customerId);assert.equal(first.data.sales[0].deliveryTracking.map,'https://maps.app.goo.gl/example');
  await h.command('sale.create',{values:{...values,newCustomer:{name:'Same person',phone:'+233540000001'}}});
  assert.equal((await h.repo.read()).customers.length,2);
  const before=fs.readFileSync(h.file,'utf8');
  await assert.rejects(h.command('sale.create',{values:{...values,newCustomer:{name:'Another',phone:'0540000002'},items:[{product:0,qty:100,price:70}]}}),/Insufficient/);
  assert.equal(fs.readFileSync(h.file,'utf8'),before,'Failed orders must not leave a customer behind');
  await assert.rejects(h.command('sale.create',{values:{...values,map:'javascript:alert(1)'}}),/full location link/);
});

test('status-only deliveries preserve details, consume no additional stock and still enforce holds',async t=>{
  const h=await harness(t),batch=await approvedStock(h),id=(await h.command('sale.create',{values:order({provider:'Yango',location:'Spintex'})})).result.id;
  await h.command('delivery.update',{id,values:{status:'Out for delivery'}});
  let result=await h.command('delivery.update',{id,values:{status:'Delivered'}});
  assert.equal(result.data.sales[0].status,'Delivered');assert.equal(result.data.sales[0].deliveryTracking.provider,'Yango');assert.equal(result.data.sales[0].deliveryTracking.leftAt,'');assert.equal(result.data.products[0].stock,8);
  await assert.rejects(h.command('delivery.update',{id,values:{status:'Confirmed'}}),/already left/);
  const next=(await h.command('sale.create',{values:order()})).result.id;
  await h.command('batch.hold',{id:batch,values:{reason:'Quality review'}});
  await assert.rejects(h.command('delivery.update',{id:next,values:{status:'Delivered'}}),/quality hold/);
});

test('inspections retain all three readings and moisture is still required for approval',async t=>{
  const h=await harness(t),id=(await h.command('batch.receive',{values:{supplierId:'sup1',qty:10,cost:200,date:'2026-12-01'}})).result.id;
  const values={moisture:18,brix:81,refractiveIndex:1.49,aroma:'Acceptable',foreign:'Absent',ferment:'Absent',status:'Approved',date:'2026-12-01'};
  const result=await h.command('batch.inspect',{id,values});const i=result.data.inspections[0];assert.equal(i.moisture,18);assert.equal(i.brix,81);assert.equal(i.refractiveIndex,1.49);assert.equal(i.inspector,actor.name);
  for(const change of [{moisture:''},{moisture:25},{brix:-1},{refractiveIndex:2.5},{moisture:' ',brix:'',refractiveIndex:''}])await assert.rejects(h.command('batch.inspect',{id,values:{...values,...change}}));
  assert.equal((await h.repo.read()).inspections.length,1);
});

test('mistaken orders can be deleted once with released stock, an audit copy and no identifier reuse',async t=>{
  const h=await harness(t);await approvedStock(h);const id=(await h.command('sale.create',{values:order()})).result.id;
  let result=await h.command('sale.delete',{id});assert.equal(result.data.sales.length,0);assert.equal(result.data.products[0].stock,10);assert.equal(result.data.audit[0].details.deletedRecord.id,id);
  await assert.rejects(h.command('sale.delete',{id}),/not found/);
  const next=(await h.command('sale.create',{values:order()})).result.id;assert.notEqual(next,id);
  await h.command('sale.cancel',{id:next,values:{reason:'Trial'}});result=await h.command('sale.delete',{id:next});assert.equal(result.data.products[0].stock,10,'Deleting a cancelled order must not release stock twice');
  const paid=(await h.command('sale.create',{values:order({paid:20})})).result.id;
  await h.command('payment.refund',{id:paid,values:{amount:20,date:'2026-12-03',method:'Cash',notes:'Test refund'}});
  await assert.rejects(h.command('sale.delete',{id:paid}),/payments or refunds/);
  const delivered=(await h.command('sale.create',{values:order()})).result.id;await h.command('delivery.update',{id:delivered,values:{status:'Delivered'}});await assert.rejects(h.command('sale.delete',{id:delivered}),/must stay on record/);
  const state=await h.repo.read();await assert.rejects(execute(structuredClone(state),'sale.delete',{id:paid},{...actor,role:'OPERATOR'}),e=>e.status===403);
});

test('only unused batches can be removed; inspections are audited and identifiers stay unique',async t=>{
  const h=await harness(t);const values={supplierId:'sup1',qty:10,cost:200,date:'2026-12-01'};
  const id=(await h.command('batch.receive',{values})).result.id;
  await h.command('batch.inspect',{id,values:{date:'2026-12-01',moisture:18,status:'Approved',aroma:'Acceptable',foreign:'Absent',ferment:'Absent'}});
  const result=await h.command('batch.delete',{id});assert.equal(result.data.batches.length,0);assert.equal(result.data.inspections.length,0);assert.equal(result.data.audit[0].details.inspections.length,1);
  const next=(await h.command('batch.receive',{values})).result.id;assert.notEqual(next,id);
  const used=await approvedStock(h);await assert.rejects(h.command('batch.delete',{id:used}),/has been used/);
  await assert.rejects(execute(structuredClone(await h.repo.read()),'batch.delete',{id:next},{...actor,role:'OPERATOR'}),e=>e.status===403);
});

test('database deletes remove sale children and inspections before their parent records',async()=>{
  const {writeRecords}=require('../lib/repository'),before=fixture(),after=fixture();before.sales=[{id:'FH-1'}];before.batches=[{id:'FH-B1'}];before.inspections=[{id:'qc1'}];const calls=[];
  const tx=new Proxy({},{get:(_,model)=>({deleteMany:async args=>calls.push({model,args})})});
  await writeRecords(tx,before,after);
  const names=calls.map(c=>c.model);assert.ok(names.indexOf('allocation')<names.indexOf('sale'));assert.ok(names.indexOf('saleItem')<names.indexOf('sale'));assert.ok(names.indexOf('inspection')<names.indexOf('batch'));
  assert.equal(calls.find(c=>c.model==='sale').args.where.workspaceId,'focus-honey');
});

test('shared locations attach to a customer or draft without changing stock, payments or order status',async t=>{
  const h=await harness(t),id=(await h.command('sale.create',{values:order({status:'Draft'})})).result.id;
  let result=await h.command('location.assign',{target:'order',id,values:{map:'geo:5.6,-0.2'}});
  assert.equal(result.data.sales[0].status,'Draft');assert.equal(result.data.sales[0].allocations.length,0);assert.equal(result.data.payments.length,0);assert.match(result.data.sales[0].deliveryTracking.map,/query=5.6%2C-0.2/);
  result=await h.command('location.assign',{target:'customer',id:'c1',values:{map:'https://maps.app.goo.gl/next'}});assert.equal(result.data.customers[0].map,'https://maps.app.goo.gl/next');assert.equal(result.data.customers[0].name,'Customer One');
  await assert.rejects(h.command('location.assign',{target:'order',id,values:{map:'javascript:alert(1)'}}));
  await h.command('sale.cancel',{id,values:{reason:'Trial'}});await assert.rejects(h.command('location.assign',{target:'order',id,values:{map:'https://maps.app.goo.gl/next'}}),/open order/);
});
