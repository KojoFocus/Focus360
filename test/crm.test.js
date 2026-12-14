const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const CRM=require('../public/crm');
const Business=require('../public/business');
const State=require('../lib/state');
const {createServer}=require('../server');
function fixture(){return CRM.initialize({customers:[{id:'c',name:'Ama',phone:'0240000000',type:'Individual',interval:30,notes:'Prefers morning calls',consent:'No'}],sales:[],batches:[],moves:[],suppliers:[],products:[],expenses:[],campaigns:[],settings:{lead:3}})}
function newEnquiry(overrides={}){return {name:'Kojo',phone:'0200000000',source:'Phone call',date:'2026-12-01',notes:'Interested in 2 litres',followUpDate:'2026-12-03',...overrides}}
test('enquiry retains caller history, avoids Ghana phone duplicates and converts in place',()=>{
  const db=fixture(),c=CRM.enquiry(db,newEnquiry());
  assert.equal(CRM.stage(db,c),'New enquiry');assert.equal(db.followUps.length,1);assert.equal(db.interactions.length,1);
  const again=CRM.enquiry(db,newEnquiry({phone:'+233 20 000 0000',notes:'Called again with a delivery question'}));
  assert.equal(again.id,c.id);assert.equal(db.customers.length,2);assert.equal(db.interactions.length,2);
  db.sales.push({id:'order1',customer:c.id,status:'Pending',date:'2026-12-04',total:170,paid:0});
  assert.equal(CRM.stage(db,c),'Customer');assert.equal(CRM.summary(db).converted,1);assert.equal(CRM.summary(db).conversion,100);
  assert.equal(CRM.metrics(db,c).purchases,0);assert.equal(db.interactions.filter(i=>i.customer===c.id).length,2);
});

test('discovery answers survive profile edits, repeat enquiries and customer exports',()=>{
  const db=fixture(),c=CRM.enquiry(db,newEnquiry({source:'Referral',sourceDetails:'  Ama at the market  ',honeyUse:'  Tea, baking and gifts  ',channel:'Call'}));
  assert.equal(c.sourceDetails,'Ama at the market');assert.equal(c.honeyUse,'Tea, baking and gifts');assert.equal(db.interactions[0].channel,'Call');
  CRM.saveContact(db,{name:c.name,phone:c.phone,location:'Accra'},c.id);
  assert.equal(c.honeyUse,'Tea, baking and gifts');
  CRM.enquiry(db,newEnquiry({source:'Instagram',sourceDetails:'Holiday post',honeyUse:'Drinks and gifts',channel:'WhatsApp'}));
  assert.equal(c.source,'Referral');assert.equal(c.sourceDetails,'Ama at the market');assert.equal(c.honeyUse,'Drinks and gifts');
  assert.equal(db.interactions[1].source,'Instagram');assert.equal(db.interactions[1].channel,'WhatsApp');
  CRM.enquiry(db,newEnquiry({source:'',honeyUse:''}));assert.equal(c.honeyUse,'Drinks and gifts');
  for(const kind of ['customers','enquiries']){const [headers,...rows]=CRM.exportRows(db,kind),row=rows.find(r=>r[0]===c.name);assert.equal(row[headers.indexOf('Source details')],'Ama at the market');assert.equal(row[headers.indexOf('Honey uses')],'Drinks and gifts');}
  CRM.saveContact(db,{name:c.name,phone:c.phone,sourceDetails:'',honeyUse:''},c.id);assert.equal(c.honeyUse,'');assert.equal(c.sourceDetails,'');
  assert.throws(()=>CRM.saveContact(db,{name:c.name,phone:c.phone,honeyUse:'a'.repeat(4001)},c.id),/4000/);
  assert.throws(()=>CRM.enquiry(db,newEnquiry({channel:'invalid'})),/contact method/);
});

test('discovery answers are optional and can be added to an existing caller',()=>{
  const db=fixture();CRM.enquiry(db,newEnquiry({phone:'0240000000',source:'Website',honeyUse:'Cooking',channel:'Call'}));
  assert.equal(db.customers[0].source,'Website');assert.equal(db.customers[0].honeyUse,'Cooking');
  const c=CRM.enquiry(db,newEnquiry({source:'',honeyUse:'',sourceDetails:''}));assert.equal(c.source,'');assert.equal(c.honeyUse,'');
});
test('frequency uses separate completed purchase dates and ignores pending orders',()=>{
  const db=fixture(),c=db.customers[0];
  db.sales=[
    {customer:'c',date:'2026-10-01',status:'Delivered',total:70,paid:70,qty:1,name:'500 ml'},
    {customer:'c',date:'2026-10-01',status:'Delivered',total:70,paid:70,qty:1,name:'500 ml'},
    {customer:'c',date:'2026-10-29',status:'Delivered',deliveryTracking:{arrivedAt:'2026-10-31T10:00:00Z'},total:170,paid:170,qty:1,name:'2 litres'},
    {customer:'c',date:'2026-11-15',status:'Pending',total:170,paid:0,qty:1,name:'2 litres'}
  ];
  const m=CRM.metrics(db,c,'2026-11-28');
  assert.equal(m.purchases,3);assert.equal(m.purchaseDays,2);assert.equal(m.averageDays,30);assert.equal(m.nextExpected,'2026-11-30');
  assert.equal(m.deliveredSales,310);assert.equal(m.favourite,'500 ml');assert.equal(m.outstanding,170);assert.equal(m.refillDue,false);db.sales.pop();assert.equal(CRM.metrics(db,c,'2026-11-28').refillDue,true);
  assert.equal(CRM.metrics(db,c,'2027-01-01').lapsed,true);
  assert.equal(CRM.metrics(fixture(),c).nextExpected,null);
});
test('follow-up completion logs an outcome and next action atomically',()=>{
  const db=fixture();const f=CRM.schedule(db,{customer:'c',dueDate:'2026-12-02',reason:'Discuss first order',channel:'Call'});
  const before=JSON.stringify(db);
  assert.throws(()=>CRM.completeFollowUp(db,f.id,{date:'2026-12-02',notes:'No answer',followUpDate:'bad-date'}));
  assert.equal(JSON.stringify(db),before);
  CRM.completeFollowUp(db,f.id,{date:'2026-12-02',notes:'No answer; retry Friday',followUpDate:'2026-12-04'});
  assert.equal(f.status,'Completed');assert.equal(db.interactions.length,1);assert.equal(CRM.queue(db).length,1);
  assert.equal(CRM.summary(db,'2026-12-04').dueFollowUps,1);
  assert.throws(()=>CRM.completeFollowUp(db,f.id,{date:'2026-12-03',notes:'Again'}));
});
test('feedback is tied to the correct customer and tracks resolution',()=>{
  const db=fixture();db.sales.push({id:'a',customer:'c',date:'2026-12-01',status:'Pending'});
  db.customers.push({id:'other',name:'Other'});db.sales.push({id:'b',customer:'other'});
  const value={customer:'c',date:'2026-12-02',orderId:'a',category:'Delivery',rating:'2',notes:'Rider arrived late',followUpDate:'2026-12-03'};
  assert.throws(()=>CRM.feedback(db,{...value,orderId:'b'}));assert.equal(db.feedback.length,0);
  assert.throws(()=>CRM.feedback(db,{...value,rating:'6'}));assert.equal(db.feedback.length,0);
  const f=CRM.feedback(db,value);assert.equal(f.rating,2);assert.equal(db.followUps.length,1);
  assert.equal(CRM.summary(db).openFeedback,1);assert.equal(CRM.summary(db).rating,'2.0');
  CRM.resolveFeedback(db,f.id,'Called customer and agreed on a delivery window');
  assert.equal(CRM.summary(db).openFeedback,0);assert.ok(f.resolvedAt);assert.match(f.resolution,/Called/);
});
test('do-not-contact blocks scheduled outreach while inbound history remains recordable',()=>{
  const db=fixture();db.customers[0].doNotContact=true;
  assert.throws(()=>CRM.schedule(db,{customer:'c',dueDate:'2026-12-01',reason:'Check-in',channel:'Call'}),/do not contact/);
  CRM.interaction(db,{customer:'c',date:'2026-12-01',channel:'Call',direction:'Inbound',notes:'Customer called with a question'});
  assert.equal(db.interactions.length,1);
  assert.throws(()=>CRM.enquiry(db,newEnquiry({phone:'0240000000'})),/do not contact/);
  CRM.enquiry(db,newEnquiry({phone:'0240000000',followUpDate:''}));
  assert.equal(db.customers.length,1);assert.equal(db.interactions.length,2);
});
test('CRM screen renders profiles, phone search, enquiries, feedback and follow-up actions safely',()=>{
  const db=fixture(),nodes=new Map();
  db.customers[0].name='<script>unsafe</script>';
  db.customers[0].source='Referral';db.customers[0].sourceDetails='<b>Ama</b>';db.customers[0].honeyUse='<i>Tea and baking</i>';
  const c=CRM.enquiry(db,newEnquiry());
  CRM.feedback(db,{customer:'c',date:'2026-12-01',rating:'5',category:'Product',notes:'<b>Great honey</b>'});
  const node=id=>{if(!nodes.has(id))nodes.set(id,{innerHTML:'',open:false,showModal(){this.open=true},close(){this.open=false}});return nodes.get(id)};
  const context=vm.createContext({CRM,Business,console,document:{getElementById:node},XMLHttpRequest:class{open(){}setRequestHeader(){}send(){this.status=200;this.responseText=JSON.stringify(db)}},alert:message=>{throw Error(message)},setTimeout,URLSearchParams});
  vm.runInContext(fs.readFileSync('public/app.js','utf8'),context);vm.runInContext(fs.readFileSync('public/customers.js','utf8'),context);vm.runInContext(fs.readFileSync('public/operations.js','utf8'),context);vm.runInContext(fs.readFileSync('public/reports.js','utf8'),context);context.fixtureData=State.normalize(db);vm.runInContext('db=fixtureData',context);
  vm.runInContext("go('Customers')",context);assert.match(node('main').innerHTML,/Log enquiry/);assert.match(node('main').innerHTML,/&lt;script&gt;/);
  vm.runInContext("profile('c')",context);assert.match(node('main').innerHTML,/Buying patterns/);assert.match(node('main').innerHTML,/Prefers morning calls/);assert.match(node('main').innerHTML,/&lt;b&gt;Great honey/);
  assert.match(node('main').innerHTML,/How they heard about us/);assert.match(node('main').innerHTML,/&lt;b&gt;Ama&lt;\/b&gt;/);assert.match(node('main').innerHTML,/&lt;i&gt;Tea and baking&lt;\/i&gt;/);
  vm.runInContext("addCustomer('c')",context);assert.match(node('modal').innerHTML,/How did they hear about us/);assert.match(node('modal').innerHTML,/name="honeyUse"/);assert.match(node('modal').innerHTML,/&lt;i&gt;Tea and baking&lt;\/i&gt;/);
  vm.runInContext('logEnquiry()',context);assert.match(node('modal').innerHTML,/Enquiry received via/);assert.match(node('modal').innerHTML,/name="sourceDetails"/);assert.match(node('modal').innerHTML,/name="honeyUse"/);
  vm.runInContext("customerSearch='baking';go('Customers')",context);assert.match(node('main').innerHTML,/&lt;script&gt;/);assert.doesNotMatch(node('main').innerHTML,/Kojo/);vm.runInContext("customerSearch=''",context);
  vm.runInContext("go('Customers','Enquiries')",context);assert.match(node('main').innerHTML,/Kojo/);
  vm.runInContext("go('Customers','Follow-ups')",context);assert.match(node('main').innerHTML,/Log outcome/);
  vm.runInContext("go('Customers','Feedback')",context);assert.match(node('main').innerHTML,/Resolve/);
  vm.runInContext("contact('c','feedback')",context);assert.match(node('modal').innerHTML,/rating from 1 to 5/);
  vm.runInContext(`profile('${c.id}')`,context);assert.match(node('main').innerHTML,/Interested in 2 litres/);
});
test('legacy snapshot replacement is disabled; CRM writes persist through commands',async t=>{
  fs.mkdirSync('tmp',{recursive:true});const folder=fs.mkdtempSync(path.resolve('tmp/crm-test-')),file=path.join(folder,'business.json');
  fs.writeFileSync(file,JSON.stringify(fixture()));
  let server=createServer({dataFile:file,auth:false});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let base='http://127.0.0.1:'+server.address().port;
  const legacy=await fetch(base+'/api/data',{method:'PUT',body:JSON.stringify(fixture())});assert.equal(legacy.status,405);
  const command={action:'enquiry.create',version:0,requestId:'test-enquiry-persistence',payload:{values:newEnquiry({source:'Instagram',sourceDetails:'Recipe reel',honeyUse:'Tea and baking',channel:'Call'})}};
  const response=await fetch(base+'/api/commands',{method:'POST',body:JSON.stringify(command)});assert.equal(response.status,200);
  await new Promise(r=>server.close(r));server=createServer({dataFile:file,auth:false});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(async()=>{await new Promise(r=>server.close(r));fs.unlinkSync(file);fs.rmdirSync(folder)});
  base='http://127.0.0.1:'+server.address().port;
  const loaded=await(await fetch(base+'/api/data')).json();assert.equal(loaded.interactions.length,1);assert.equal(loaded.followUps.length,1);assert.equal(loaded._version,1);
  assert.equal(loaded.customers[1].source,'Instagram');assert.equal(loaded.customers[1].sourceDetails,'Recipe reel');assert.equal(loaded.customers[1].honeyUse,'Tea and baking');assert.equal(loaded.interactions[0].channel,'Call');
  const edit={action:'customer.save',version:1,requestId:'test-customer-discovery-edit',payload:{id:loaded.customers[1].id,values:{name:'Kojo',phone:'0200000000',source:'Referral',sourceDetails:'Ama',honeyUse:'Gifts'}}};
  assert.equal((await fetch(base+'/api/commands',{method:'POST',body:JSON.stringify(edit)})).status,200);
  const edited=await(await fetch(base+'/api/data')).json();assert.equal(edited.customers[1].honeyUse,'Gifts');assert.equal(edited.customers[1].sourceDetails,'Ama');
  const before=fs.readFileSync(file,'utf8');
  const invalid={action:'feedback.create',version:2,requestId:'test-invalid-feedback',payload:{values:{customer:loaded.customers[1].id,date:'2026-12-01',category:'Service',rating:99,notes:'Invalid'}}};
  assert.equal((await fetch(base+'/api/commands',{method:'POST',body:JSON.stringify(invalid)})).status,400);assert.equal(fs.readFileSync(file,'utf8'),before);
  for(const kind of ['customers','enquiries','followups','feedback']){const r=await fetch(base+'/api/crm/'+kind+'.csv');assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/text\/csv/)}
});
