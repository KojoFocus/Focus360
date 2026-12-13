(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory(require('../public/crm'),require('./errors'),require('node:crypto'));else root.FocusState=factory(root.CRM,root.FocusErrors,root.crypto);})(typeof globalThis!=='undefined'?globalThis:this,function(CRM,{requireThat},crypto){
const keys=['customers','products','suppliers','sales','batches','moves','payments','inspections','expenses','campaigns','interactions','followUps','feedback','stockMovements'];
const cents=value=>Math.round(Number(value||0)*100);
const ml=value=>Math.round(Number(value||0)*1000);
const uid=prefix=>prefix+'-'+crypto.randomUUID();
function empty(){return normalize({customers:[],sales:[],products:[{id:'prod-500',name:'500 ml',litres:.5,price:70,stock:0},{id:'prod-2l',name:'2 litres',litres:2,price:170,stock:0},{id:'prod-45l',name:'4.5 litres',litres:4.5,price:350,stock:0},{id:'prod-25l',name:'25 litres',litres:25,price:1600,stock:0}],settings:{interval:60,lead:3,limit:2,qcMoistureMax:20}});}
function normalize(input){
  const db=structuredClone(input);CRM.initialize(db);
  for(const key of keys)db[key]=db[key]||[];
  db.settings={interval:60,lead:3,limit:2,qcMoistureMax:20,...db.settings};
  for(const key of keys)db[key].forEach((r,i)=>{r.id=String(r.id||key+'-'+(i+1));});
  db.products.forEach(p=>{p.stock=Number(p.stock||0);p.price=Number(p.price);p.litres=Number(p.litres);});
  db.moves.forEach(m=>{m.product=Number(m.product);m.qty=Number(m.qty);m.remaining=Number(m.remaining);m.status=m.status||'Available';});
  db.batches.forEach(b=>{b.qty=Number(b.qty);b.remaining=Number(b.remaining);b.cost=Number(b.cost||0);});
  for(const s of db.sales){
    s.qty=Number(s.qty);s.total=Number(s.total);s.paid=Number(s.paid||0);
    if(!s.items)s.items=[{product:Number(s.product),qty:s.qty,name:s.name,price:(s.total+Number(s.discount||0)-Number(s.delivery||0))/s.qty,litres:Number(s.litres||0)/s.qty}];
    s.allocations=s.allocations||[];
    for(const a of s.allocations){if(!a.lot){const lot=db.moves.find(m=>m.batch===a.batch&&m.product===Number(s.product));if(lot)a.lot=lot.id;}a.product=Number(a.product??s.product);a.qty=Number(a.qty);}
    if(s.paid>0&&!db.payments.some(p=>p.sale===s.id))db.payments.push({id:'opening-'+s.id,sale:s.id,reference:'OPEN-'+s.id,amount:s.paid,kind:'Payment',date:s.date,method:s.method||'Other',opening:true,customerName:db.customers.find(c=>c.id===s.customer)?.name||'Walk-in',description:s.name});
  }
  reconcile(db);return db;
}
function reconcile(db){
  db.products.forEach((p,i)=>{p.stock=db.moves.filter(l=>l.product===i&&l.status==='Available'&&db.batches.find(b=>b.id===l.batch)?.status==='Approved').reduce((n,l)=>n+Number(l.remaining),0);});
  db.sales.forEach(s=>{s.paid=db.payments.filter(p=>p.sale===s.id).reduce((n,p)=>n+cents(p.amount)*(p.kind==='Refund'?-1:1),0)/100;});
}
function validate(db){
  for(const key of keys){requireThat(Array.isArray(db[key]),'Invalid '+key);const ids=db[key].map(r=>r.id);requireThat(new Set(ids).size===ids.length,'Duplicate '+key+' identifiers.');}
  const finite=(n)=>Number.isFinite(Number(n));
  db.products.forEach(p=>requireThat(finite(p.price)&&p.price>=0&&Number.isInteger(p.stock)&&p.stock>=0&&ml(p.litres)>0,'Invalid product quantities or prices.'));
  db.batches.forEach(b=>requireThat(ml(b.qty)>0&&ml(b.remaining)>=0&&ml(b.remaining)<=ml(b.qty)&&cents(b.cost)>=0,'Invalid batch quantities or cost.'));
  db.moves.forEach(l=>requireThat(db.batches.some(b=>b.id===l.batch)&&db.products[l.product]&&Number.isInteger(l.qty)&&l.qty>0&&Number.isInteger(l.remaining)&&l.remaining>=0&&l.remaining<=l.qty,'Invalid packaging lot.'));
  db.sales.forEach(s=>{requireThat(db.customers.some(c=>c.id===s.customer)&&finite(s.total)&&cents(s.total)>=0&&cents(s.paid)>=0&&cents(s.paid)<=cents(s.total),'Invalid order amounts or customer.');s.items.forEach(i=>requireThat(db.products[i.product]&&Number.isInteger(i.qty)&&i.qty>0&&finite(i.price)&&i.price>=0,'Invalid order item.'));s.allocations.forEach(a=>requireThat(db.moves.some(l=>l.id===a.lot)&&Number.isInteger(a.qty)&&a.qty>0,'Invalid stock allocation.'));});
  db.payments.forEach(p=>requireThat(db.sales.some(s=>s.id===p.sale)&&Number.isInteger(cents(p.amount))&&cents(p.amount)>0&&CRM.validDate(p.date)&&['Payment','Refund'].includes(p.kind),'Invalid payment record.'));
  db.expenses.forEach(e=>requireThat(finite(e.amount)&&e.amount>0&&CRM.validDate(e.date),'Invalid expense.'));
  CRM.validateRecords(db);return db;
}
return {keys,cents,ml,uid,empty,normalize,reconcile,validate};
});
