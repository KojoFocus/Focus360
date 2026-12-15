(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory(require('../public/crm'),require('../public/business'),require('./state'),require('./errors'));else root.FocusCommands=factory(root.CRM,root.Business,root.FocusState,root.FocusErrors);})(typeof globalThis!=='undefined'?globalThis:this,function(CRM,Business,S,{requireThat,AppError}){
const text=(value,label,max=4000)=>{const s=String(value||'').trim();requireThat(s.length>0&&s.length<=max,'Enter '+label+'.');return s;};
const date=value=>{requireThat(CRM.validDate(value),'Choose a valid date.');return value;};
function amount(value,label,{zero=true}={}){const n=Number(value||0);requireThat(Number.isFinite(n)&&n>=0&&(zero||n>0)&&S.cents(n)<=2000000000&&Math.abs(n*100-Math.round(n*100))<.00001,'Enter a valid '+label+' with at most two decimal places.');return S.cents(n)/100;}
function quantity(value,label='quantity'){const n=Number(value);requireThat(Number.isInteger(n)&&n>0&&n<=1000000,'Enter a positive whole-number '+label+'.');return n;}
const find=(rows,id,label)=>{const record=rows.find(r=>r.id===String(id));requireThat(record,label+' not found.',404);return record;};
const product=(db,index)=>{const p=db.products[Number(index)];requireThat(p,'Product not found.');return p;};
function movement(db,type,details){db.stockMovements.push({id:S.uid('stock'),type,date:new Date().toISOString(),...details});}
function reserve(db,sale){
  if(sale.allocations.length&&!sale.reservationReleased)return;
  const allocations=[];
  for(const item of sale.items){
    let remaining=item.qty;
    const lots=db.moves.filter(l=>l.product===item.product&&l.status==='Available'&&db.batches.find(b=>b.id===l.batch)?.status==='Approved'&&l.remaining>0).sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
    requireThat(lots.reduce((n,l)=>n+l.remaining,0)>=remaining,'Insufficient approved stock for '+item.name+'. Save a draft or package more approved honey.');
    for(const lot of lots){const take=Math.min(remaining,lot.remaining);if(take){lot.remaining-=take;remaining-=take;allocations.push({lot:lot.id,batch:lot.batch,product:item.product,qty:take});}if(!remaining)break;}
  }
  sale.allocations=allocations;sale.reservationReleased=false;
  movement(db,'Reserved',{sale:sale.id,allocations});
}
function requireRelease(db,sale){
  for(const a of sale.allocations){const lot=find(db.moves,a.lot,'Packaging lot'),batch=find(db.batches,a.batch,'Batch');requireThat(batch.status==='Approved'&&lot.status==='Available','Order is on quality hold: '+batch.id+'. Resolve the batch hold before dispatch or delivery.');}
}
function payment(db,sale,v,kind,actor){
  const value=amount(v.amount,kind==='Refund'?'refund amount':'payment amount',{zero:false});
  requireThat(kind==='Refund'?S.cents(value)<=S.cents(sale.paid):S.cents(value)<=S.cents(sale.total)-S.cents(sale.paid),kind==='Refund'?'Refund exceeds the amount paid.':'Payment exceeds the outstanding balance.');
  requireThat(kind==='Refund'||!['Cancelled','Returned'].includes(sale.status),'This order cannot receive payments.');
  const reference=(kind==='Refund'?'RFN-':'RCP-')+sale.id+'-'+String(db.payments.filter(p=>p.sale===sale.id).length+1).padStart(3,'0');
  const contact=find(db.customers,sale.customer,'Customer');
  const record={id:S.uid('pay'),reference,sale:sale.id,kind,amount:value,date:date(v.date),method:text(v.method||sale.method,'payment method',80),
    customerName:contact.name,customerLocation:contact.location||'',description:sale.name,orderTotal:sale.total,balanceAfter:(S.cents(sale.total)-S.cents(sale.paid)+(kind==='Refund'?S.cents(value):-S.cents(value)))/100,recordedBy:actor.email,createdAt:new Date().toISOString(),notes:String(v.notes||'').trim()};
  db.payments.push(record);S.reconcile(db);sale.method=record.method;return record;
}
function contactValues(v){const keys=['name','phone','type','location','map','stage','source','sourceDetails','honeyUse','preferredChannel','interval','birthday','consent','doNotContact','notes'];return Object.fromEntries(keys.filter(k=>v[k]!==undefined).map(k=>[k,v[k]]));}
async function applyCommand(db,action,input,actor){
  const v=input.values||input;
  switch(action){
    case 'location.assign':{
      const map=CRM.locationLink(v.map);requireThat(map,'Share a location first.');
      requireThat(['customer','order'].includes(input.target),'Choose a customer or an open order.');
      if(input.target==='customer'){
        const c=find(db.customers,input.id,'Customer');c.map=map;return {id:c.id,customerId:c.id};
      }
      const s=find(db.sales,input.id,'Order');
      requireThat(['Draft','Pending','Confirmed','Out for delivery'].includes(s.status),'Choose an open order for this location.');
      s.deliveryTracking={...s.deliveryTracking,map};return {id:s.id};
    }
    case 'customer.save':{const c=CRM.saveContact(db,contactValues(v),input.id);return {id:c.id,customerId:c.id};}
    case 'enquiry.create':{const c=CRM.enquiry(db,{...contactValues(v),channel:v.channel,date:v.date,followUpDate:v.followUpDate});return {id:c.id,customerId:c.id};}
    case 'customer.stage':{const c=find(db.customers,input.id,'Contact');requireThat(CRM.stages.includes(v.stage),'Invalid stage.');c.stage=db.sales.some(s=>s.customer===c.id&&!['Draft','Cancelled','Returned'].includes(s.status))?'Customer':v.stage;return {id:c.id};}
    case 'interaction.create':return {id:CRM.interaction(db,v).id};
    case 'followup.create':return {id:CRM.schedule(db,v).id};
    case 'followup.complete':return {id:CRM.completeFollowUp(db,input.id,v).id};
    case 'followup.cancel':{const f=find(db.followUps,input.id,'Follow-up');requireThat(f.status==='Open','This follow-up is no longer open.');f.status='Cancelled';f.outcome=text(v.reason,'a cancellation reason');f.completedAt=new Date().toISOString();return {id:f.id};}
    case 'feedback.create':return {id:CRM.feedback(db,v).id};
    case 'feedback.resolve':return {id:CRM.resolveFeedback(db,input.id,v.resolution).id};
    case 'supplier.create':{const s={id:S.uid('supplier'),name:text(v.name,'supplier name',150),phone:String(v.phone||'').trim(),location:String(v.location||'').trim()};db.suppliers.push(s);return {id:s.id};}
    case 'product.update':{const p=product(db,input.product);p.name=text(v.name,'product name',100);p.price=amount(v.price,'retail price');return {id:p.id};}
    case 'expense.create':{const e={id:S.uid('expense'),name:text(v.name,'expense description'),amount:amount(v.amount,'expense amount',{zero:false}),date:date(v.date)};db.expenses.push(e);return {id:e.id};}
    case 'settings.update':{
      requireThat(actor.role==='OWNER','Only the owner can change settings.',403);
      for(const [key,min,max] of [['lead',0,60],['interval',1,365],['limit',0,30]]){if(v[key]!==undefined){const n=Number(v[key]);requireThat(Number.isInteger(n)&&n>=min&&n<=max,'Invalid '+key+' preference.');db.settings[key]=n;}}
      return {id:'settings'};
    }
    case 'campaign.create':{
      const c={id:String(Date.now()),name:text(v.name,'campaign name',120),audience:v.audience,location:String(v.location||''),channel:v.channel,message:text(v.message,'campaign message'),date:date(v.date),repeat:v.repeat,status:'Draft'};
      requireThat(['All opted-in customers','Due for refill','Distributors','By location'].includes(c.audience)&&['WhatsApp','SMS'].includes(c.channel)&&['Once','Monthly','Every two months'].includes(c.repeat),'Invalid campaign options.');db.campaigns.push(c);return {id:c.id};
    }
    case 'sale.create':{
      let customer;
      if(v.newCustomer){
        text(v.newCustomer.name,'customer name',150);
        const phone=CRM.normalizePhone(v.newCustomer.phone);
        requireThat(phone.length>=7&&phone.length<=15,'Enter a reachable phone number.');
        customer=db.customers.find(c=>CRM.normalizePhone(c.phone)===phone)||CRM.saveContact(db,{...contactValues(v.newCustomer),type:'Individual',stage:'Customer',preferredChannel:'WhatsApp',consent:'No',interval:30});
      }else customer=find(db.customers,v.customer,'Customer');
      requireThat(Array.isArray(v.items)&&v.items.length>0&&v.items.length<=30,'Add one or more order items.');
      const items=v.items.map(i=>{const p=product(db,i.product);return {product:Number(i.product),name:p.name,qty:quantity(i.qty),price:amount(i.price===''||i.price===undefined?p.price:i.price,'unit price'),litres:p.litres};});
      requireThat(new Set(items.map(i=>i.product)).size===items.length,'Combine repeated products into one line.');
      const subtotal=items.reduce((n,i)=>n+S.cents(i.price)*i.qty,0),discount=amount(v.discount,'discount'),delivery=amount(v.delivery,'delivery charge');
      requireThat(S.cents(discount)<=subtotal,'Discount cannot exceed the item subtotal.');
      const total=(subtotal-S.cents(discount)+S.cents(delivery))/100;
      requireThat(S.cents(total)<=2000000000,'Order total is too large.');
      const next=Math.max(Number(db.settings.orderSequence)||0,...db.sales.map(s=>Number(s.id.match(/^FH-(\d+)$/)?.[1]||0)))+1;
      db.settings.orderSequence=next;
      requireThat(['Draft','Confirmed'].includes(v.status),'Choose draft or confirmed.');
      const initialPayment=amount(v.paid,'initial payment');
      const sale={id:'FH-'+String(next).padStart(4,'0'),customer:customer.id,invoiceCustomerName:customer.name,invoiceCustomerLocation:customer.location||'',date:date(v.date),status:v.status==='Confirmed'?'Confirmed':'Draft',items,
        name:items.map(i=>i.name).join(', '),qty:items.reduce((n,i)=>n+i.qty,0),product:String(items[0].product),litres:items.reduce((n,i)=>n+i.litres*i.qty,0),subtotal:subtotal/100,discount,delivery,total,paid:0,method:v.method||'Mobile Money',allocations:[],deliveryTracking:Business.validateDelivery({provider:v.provider,location:v.location??customer.location,map:CRM.locationLink(v.map??customer.map)}),createdAt:new Date().toISOString()};
      if(sale.status==='Confirmed')reserve(db,sale);
      db.sales.push(sale);if(initialPayment>0)payment(db,sale,{amount:initialPayment,method:sale.method,date:sale.date},'Payment',actor);
      if(sale.status==='Confirmed'){customer.stage='Customer';customer.convertedAt=customer.convertedAt||new Date().toISOString();}
      return {id:sale.id,customerId:customer.id};
    }
    case 'sale.delete':{
      requireThat(actor.role==='OWNER','Only the owner can delete mistaken records.',403);
      const s=find(db.sales,input.id,'Order');
      requireThat(['Draft','Pending','Confirmed','Cancelled'].includes(s.status)&&!s.deliveryTracking?.leftAt&&!s.deliveryTracking?.arrivedAt,'Dispatched or delivered orders must stay on record. Use return or cancellation.');
      requireThat(!db.payments.some(p=>p.sale===s.id),'Orders with payments or refunds must stay on record.');
      requireThat(!db.feedback.some(f=>f.orderId===s.id),'Remove the related feedback link before deleting this order.');
      db.settings.orderSequence=Math.max(Number(db.settings.orderSequence)||0,...db.sales.map(r=>Number(r.id.match(/^FH-(\d+)$/)?.[1]||0)));
      if(!s.reservationReleased)s.allocations.forEach(a=>{find(db.moves,a.lot,'Packaging lot').remaining+=a.qty;});
      db.sales=db.sales.filter(r=>r.id!==s.id);
      movement(db,'Mistaken order deleted',{sale:s.id});
      return {id:s.id,deletedRecord:structuredClone(s)};
    }
    case 'sale.confirm':{
      const s=find(db.sales,input.id,'Order');requireThat(['Draft','Pending'].includes(s.status),'Only a draft or pending order can be confirmed.');reserve(db,s);s.status='Confirmed';const c=find(db.customers,s.customer,'Customer');s.invoiceCustomerName=c.name;s.invoiceCustomerLocation=c.location||'';c.stage='Customer';c.convertedAt=c.convertedAt||new Date().toISOString();return {id:s.id};
    }
    case 'sale.cancel':{
      const s=find(db.sales,input.id,'Order');requireThat(['Draft','Pending','Confirmed'].includes(s.status),'Only an order that has not left can be cancelled.');requireThat(S.cents(s.paid)===0,'Refund recorded payments before cancelling.');s.cancellationReason=text(v.reason,'a cancellation reason');
      if(!s.reservationReleased){s.allocations.forEach(a=>{find(db.moves,a.lot,'Packaging lot').remaining+=a.qty;});s.reservationReleased=true;}
      s.status='Cancelled';s.cancelledAt=new Date().toISOString();movement(db,'Reservation released',{sale:s.id});return {id:s.id};
    }
    case 'sale.return':{
      const s=find(db.sales,input.id,'Order');requireThat(['Delivered','Out for delivery'].includes(s.status),'Only dispatched or delivered orders can be returned.');s.returnReason=text(v.reason,'a return reason');
      for(const a of s.allocations)db.moves.push({id:S.uid('return-lot'),batch:a.batch,product:a.product,qty:a.qty,remaining:a.qty,status:'Quarantined',date:CRM.day(),returnSale:s.id});
      s.status='Returned';s.returnedAt=new Date().toISOString();movement(db,'Returned to quarantine',{sale:s.id});return {id:s.id};
    }
    case 'payment.record':{const s=find(db.sales,input.id,'Order'),p=payment(db,s,v,'Payment',actor);return {id:p.id,reference:p.reference};}
    case 'payment.refund':{const s=find(db.sales,input.id,'Order');text(v.notes,'the refund reason');const p=payment(db,s,v,'Refund',actor);return {id:p.id,reference:p.reference};}
    case 'delivery.update':{
      const s=find(db.sales,input.id,'Order');requireThat(!['Draft','Cancelled','Returned'].includes(s.status),'Confirm this order before updating delivery.');
      const d=Business.validateDelivery({...s.deliveryTracking,...v,map:CRM.locationLink(v.map??s.deliveryTracking?.map)});
      if(s.deliveryTracking?.leftAt)requireThat(d.leftAt,'Keep the recorded departure time.');if(s.deliveryTracking?.arrivedAt)requireThat(d.arrivedAt,'Keep the recorded arrival time.');
      const status=v.status||(d.arrivedAt?'Delivered':d.leftAt?'Out for delivery':s.status);
      requireThat(['Pending','Confirmed','Out for delivery','Delivered'].includes(status),'Choose a valid delivery status.');
      const rank={Pending:0,Confirmed:0,'Out for delivery':1,Delivered:2};
      requireThat(rank[status]>=rank[s.status],'Use return / failed delivery for an order that has already left.');
      requireThat(!d.arrivedAt||status==='Delivered','Keep a completed delivery marked delivered.');
      requireThat(!d.leftAt||['Out for delivery','Delivered'].includes(status),'Keep a dispatched order marked out for delivery or delivered.');
      if(d.leftAt||d.arrivedAt||['Out for delivery','Delivered'].includes(status)){reserve(db,s);requireRelease(db,s);}
      s.deliveryTracking=d;s.status=status;return {id:s.id};
    }
    case 'batch.receive':{
      const supplier=find(db.suppliers,v.supplierId,'Supplier'),qty=Number(v.qty);requireThat(Number.isFinite(qty)&&S.ml(qty)>0&&S.ml(qty)<=2000000000,'Enter a valid honey quantity.');
      const next=Math.max(Number(db.settings.batchSequence)||0,...db.batches.map(b=>Number(b.id.match(/^FH-B(\d+)$/)?.[1]||0)))+1;db.settings.batchSequence=next;
      const b={id:'FH-B'+String(next).padStart(4,'0'),supplierId:supplier.id,supplier:supplier.name,qty:S.ml(qty)/1000,remaining:S.ml(qty)/1000,cost:amount(v.cost,'purchase cost'),source:String(v.source||''),date:date(v.date),status:'Pending'};
      db.batches.push(b);movement(db,'Honey received',{batch:b.id,litres:b.qty});return {id:b.id};
    }
    case 'batch.delete':{
      requireThat(actor.role==='OWNER','Only the owner can delete mistaken records.',403);
      const b=find(db.batches,input.id,'Batch');
      requireThat(!db.moves.some(l=>l.batch===b.id)&&!db.sales.some(s=>s.allocations.some(a=>a.batch===b.id))&&S.ml(b.remaining)===S.ml(b.qty),'This batch has been used. Keep its stock and trace history.');
      db.settings.batchSequence=Math.max(Number(db.settings.batchSequence)||0,...db.batches.map(r=>Number(r.id.match(/^FH-B(\d+)$/)?.[1]||0)));
      const inspections=db.inspections.filter(i=>i.batch===b.id);db.inspections=db.inspections.filter(i=>i.batch!==b.id);db.batches=db.batches.filter(r=>r.id!==b.id);
      movement(db,'Mistaken batch deleted',{batch:b.id});
      return {id:b.id,deletedRecord:structuredClone(b),inspections};
    }
    case 'batch.inspect':{
      const b=find(db.batches,input.id,'Batch');
      const measurement=(key,legacyScale,min,max)=>{const raw=v[key]??(v.scale===legacyScale?v.reading:undefined);if(raw===undefined||raw===null||String(raw).trim()==='')return null;const n=Number(raw);requireThat(Number.isFinite(n)&&n>=min&&n<=max,'Enter a valid '+key+' reading.');return n;};
      const moisture=measurement('moisture','Honey moisture %',0,100),brix=measurement('brix','Brix %',0,100),refractiveIndex=measurement('refractiveIndex','Refractive index',1,2);
      requireThat([moisture,brix,refractiveIndex].some(n=>n!==null),'Enter at least one inspection reading.');
      const scale=moisture!==null?'Honey moisture %':brix!==null?'Brix %':'Refractive index',reading=moisture??brix??refractiveIndex;
      requireThat(['Approved','On hold','Rejected'].includes(v.status),'Choose an inspection decision.');
      requireThat(['Acceptable','Unacceptable'].includes(v.aroma)&&['Absent','Present'].includes(v.foreign)&&['Absent','Present'].includes(v.ferment),'Complete the quality observations.');
      if(v.status==='Approved')requireThat(moisture!==null&&moisture<=Number(db.settings.qcMoistureMax)&&v.foreign==='Absent'&&v.ferment==='Absent'&&v.aroma==='Acceptable','This batch cannot be approved with these results. Record moisture within the acceptance limit and resolve any inspection failures.');
      const entry={id:S.uid('qc'),batch:b.id,inspector:text(v.inspector||actor.name,'inspector name',150),date:date(v.date),scale,reading,moisture,brix,refractiveIndex,colour:String(v.colour||''),aroma:v.aroma,foreign:v.foreign,ferment:v.ferment,notes:String(v.notes||''),labReference:String(v.labReference||''),status:v.status,createdAt:new Date().toISOString()};
      db.inspections.push(entry);Object.assign(b,{status:entry.status,reading,scale,moisture,brix,refractiveIndex});
      return {id:b.id,inspection:entry.id,affectedOrders:db.sales.filter(s=>s.allocations.some(a=>a.batch===b.id)).map(s=>s.id)};
    }
    case 'batch.hold':{const b=find(db.batches,input.id,'Batch');const reason=text(v.reason,'the hold reason');b.status='On hold';db.inspections.push({id:S.uid('qc'),batch:b.id,status:'On hold',inspector:actor.name,date:CRM.day(),notes:reason,createdAt:new Date().toISOString()});return {id:b.id,reason};}
    case 'stock.package':{
      const b=find(db.batches,v.batch,'Batch'),p=product(db,v.product),qty=quantity(v.qty),needed=S.ml(p.litres)*qty;
      requireThat(b.status==='Approved','Only approved honey can be packaged.');requireThat(needed<=S.ml(b.remaining),'Insufficient approved bulk honey.');
      b.remaining=(S.ml(b.remaining)-needed)/1000;const lot={id:S.uid('lot'),batch:b.id,product:Number(v.product),qty,remaining:qty,status:'Available',date:date(v.date||CRM.day())};db.moves.push(lot);movement(db,'Packaged',{lot:lot.id,batch:b.id,product:p.id,qty});return {id:lot.id};
    }
    case 'stock.releaseReturn':{const lot=find(db.moves,input.id,'Packaging lot');requireThat(lot.status==='Quarantined','This lot is not quarantined.');requireThat(find(db.batches,lot.batch,'Batch').status==='Approved','The source batch must be approved before returned stock can be released.');lot.releaseReason=text(v.reason,'the inspection and release reason');lot.status='Available';lot.releasedBy=actor.email;lot.releasedAt=new Date().toISOString();movement(db,'Returned stock released',{lot:lot.id,reason:lot.releaseReason});return {id:lot.id};}
    default:throw new AppError('Unknown operation.',400);
  }
}
async function execute(db,action,input,actor){
  const before=Object.fromEntries(S.keys.map(key=>[key,new Set(db[key].map(r=>r.id))]));
  const result=await applyCommand(db,action,input,actor);
  return {...result,created:Object.fromEntries(S.keys.map(key=>[key,db[key].filter(r=>!before[key].has(r.id)).map(r=>r.id)]))};
}
return {execute,reserve,amount};
});
