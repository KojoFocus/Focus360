(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.CRM=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const validationError=message=>Object.assign(new Error(message),{status:400});
  const stages=['New enquiry','Contacted','Interested','Customer','Closed'];
  const channels=['Call','WhatsApp','SMS','In person','Other'];
  const sources=['Phone call','WhatsApp','Walk-in','Website','Referral','Instagram','Facebook','TikTok','Google search','Event / market','Other'];
  const dateOnly=value=>String(value||'').slice(0,10);
  const day=()=>new Date().toISOString().slice(0,10);
  const uid=()=> 'crm-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,11);
  function validDate(value){return /^\d{4}-\d{2}-\d{2}$/.test(value||'')&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;}
  function addDays(value,n){return new Date(Date.parse(value)+n*86400000).toISOString().slice(0,10);}
  const gap=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/86400000);
  function initialize(db){
    for(const key of ['followUps','interactions','feedback']){
      if(db[key]===undefined)db[key]=[];
      if(!Array.isArray(db[key]))throw validationError('Invalid '+key+' records.');
    }
    return db;
  }
  function normalizePhone(value){let n=String(value||'').replace(/\D/g,'');if(n.startsWith('00233'))n=n.slice(2);if(n.startsWith('0')&&n.length===10)n='233'+n.slice(1);return n;}
  function locationLink(value){
    const text=String(value||'').trim();if(!text)return '';
    const coordinates=text.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    const geo=text.match(/^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:\?([^\s]*))?$/i);
    if(coordinates||geo){
      let latitude=Number((coordinates||geo)[1]),longitude=Number((coordinates||geo)[2]);
      if(geo?.[3]){
        const query=new URLSearchParams(geo[3]).get('q'),point=query?.match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)(?:\s*\([^)]*\))?$/);
        if(point){latitude=Number(point[1]);longitude=Number(point[2]);}
        else if(query&&latitude===0&&longitude===0)return 'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(query);
      }
      if(Math.abs(latitude)>90||Math.abs(longitude)>180)throw validationError('These location coordinates are outside the valid range.');
      return 'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(latitude+','+longitude);
    }
    const match=text.match(/https?:\/\/[^\s<>]+/i);
    const candidate=(match?match[0]:text).replace(/[),.;]+$/,'');
    try{const url=new URL(candidate);if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw Error();return url.href;}
    catch{throw validationError('Share a place from Maps, or paste its full location link or coordinates.');}
  }
  function contactByPhone(db,phone,except){const n=normalizePhone(phone);return n?db.customers.find(c=>c.id!==except&&normalizePhone(c.phone)===n):undefined;}
  function stage(db,c){return db.sales.some(s=>s.customer===c.id&&!['Draft','Cancelled','Returned'].includes(s.status))?'Customer':c.stage||'Customer';}
  function metrics(db,c,on=day()){
    const orders=db.sales.filter(s=>s.customer===c.id);
    const delivered=orders.filter(s=>s.status==='Delivered');
    const dates=[...new Set(delivered.map(s=>dateOnly(s.deliveryTracking?.arrivedAt||s.date)).filter(validDate))].sort();
    const intervals=dates.slice(1).map((d,i)=>gap(dates[i],d));
    const averageDays=intervals.length?Math.round(intervals.reduce((a,b)=>a+b,0)/intervals.length):null;
    const volumes=dates.map(d=>delivered.filter(s=>dateOnly(s.deliveryTracking?.arrivedAt||s.date)===d).reduce((n,s)=>n+Number(s.litres||0),0));
    const measuredDays=intervals.reduce((n,d)=>n+d,0),priorVolume=volumes.slice(0,-1).reduce((n,v)=>n+v,0);
    const quantityInterval=measuredDays>0&&priorVolume>0&&volumes.at(-1)>0?Math.max(1,Math.min(3650,Math.round(volumes.at(-1)/(priorVolume/measuredDays)))):null;
    const interval=quantityInterval||averageDays||Number(c.interval)||30,lastPurchase=dates.at(-1)||null;
    const nextExpected=lastPurchase?addDays(lastPurchase,Math.max(1,interval)):null;
    const daysSince=lastPurchase?gap(lastPurchase,on):null;
    const lead=Math.max(0,Number(db.settings?.lead)||0);
    const hasOpenOrder=orders.some(s=>['Pending','Confirmed','Out for delivery'].includes(s.status));
    const contacts=(db.interactions||[]).filter(i=>i.customer===c.id&&i.direction==='Outbound'&&validDate(i.date)).map(i=>i.date).sort();
    const lastContact=contacts.at(-1)||null;
    const recentContact=lastContact&&gap(lastContact,on)>=0&&gap(lastContact,on)<Number(db.settings?.retentionCooldownDays||7);
    const futureFollowUp=(db.followUps||[]).some(f=>f.customer===c.id&&f.status==='Open'&&f.dueDate>on);
    const refillDue=Boolean(nextExpected&&gap(on,nextExpected)<=lead&&!hasOpenOrder&&!recentContact&&!futureFollowUp&&!c.doNotContact);
    const lapsed=Boolean(nextExpected&&gap(nextExpected,on)>=interval);
    const products=new Map();for(const s of delivered)products.set(s.name,(products.get(s.name)||0)+Number(s.qty||0));
    return {orders:orders.length,purchases:delivered.length,purchaseDays:dates.length,deliveredSales:delivered.reduce((a,s)=>a+Number(s.total||0),0),
      outstanding:orders.filter(s=>!['Draft','Cancelled','Returned'].includes(s.status)).reduce((a,s)=>a+Number(s.total||0)-Number(s.paid||0),0),averageDays,lastPurchase,nextExpected,daysSince,
      favourite:[...products].sort((a,b)=>b[1]-a[1])[0]?.[0]||'',refillDue,lapsed,lastContact,hasOpenOrder,quantityInterval,
      confidence:dates.length>=5?'Established pattern':dates.length>=3?'Developing pattern':'Early estimate',
      segment:!delivered.length?'No completed purchases':lapsed?'Lapsed':refillDue?'Refill due':dates.length>1?'Repeat customer':'First purchase'};
  }
  function validateContact(value){
    const name=String(value.name||'').trim(),phone=String(value.phone||'').trim(),n=normalizePhone(phone);
    if(!name)throw validationError('Enter a name.');
    if(n.length<7||n.length>15)throw validationError('Enter a reachable phone number, including the country code where needed.');
    if(value.interval!==''&&value.interval!==undefined&&(!Number.isFinite(Number(value.interval))||Number(value.interval)<1||Number(value.interval)>3650))throw validationError('Refill interval must be between 1 and 3650 days.');
    if(value.stage&&!stages.includes(value.stage))throw validationError('Choose a valid contact stage.');
    for(const key of ['sourceDetails','honeyUse']){
      if(value[key]!==undefined){value={...value,[key]:String(value[key]).trim()};if(value[key].length>4000)throw validationError('Keep '+(key==='honeyUse'?'honey uses':'source details')+' within 4000 characters.');}
    }
    return {...value,...(value.map!==undefined?{map:locationLink(value.map)}:{}),name,phone,doNotContact:value.doNotContact===true||value.doNotContact==='Yes'};
  }
  function saveContact(db,value,id){
    initialize(db);const v=validateContact(value),existing=id?db.customers.find(c=>c.id===id):null;
    if(id&&!existing)throw validationError('Contact not found.');
    const duplicate=contactByPhone(db,v.phone,id);if(duplicate)throw validationError('This phone number belongs to '+duplicate.name+'. Open their profile instead.');
    const record={...(existing||{id:uid(),createdAt:new Date().toISOString()}),...v};
    if(db.sales.some(s=>s.customer===record.id&&!['Draft','Cancelled','Returned'].includes(s.status)))record.stage='Customer';
    if(existing)Object.assign(existing,record);else db.customers.push(record);
    return existing||record;
  }
  function requireContact(db,id){const c=db.customers.find(c=>c.id===id);if(!c)throw validationError('Contact not found.');return c;}
  function validateFollowUp(db,value){
    const c=requireContact(db,value.customer);
    if(c.doNotContact)throw validationError('This contact is marked do not contact. Update their contact preference before scheduling outreach.');
    if(!validDate(value.dueDate))throw validationError('Choose a valid follow-up date.');
    if(!String(value.reason||'').trim())throw validationError('Add a reason for the follow-up.');
    if(!channels.includes(value.channel))throw validationError('Choose a follow-up channel.');
  }
  function schedule(db,value){initialize(db);validateFollowUp(db,value);const f={id:uid(),customer:value.customer,dueDate:value.dueDate,reason:String(value.reason).trim(),channel:value.channel,status:'Open',createdAt:new Date().toISOString()};db.followUps.push(f);return f;}
  function interaction(db,value){
    initialize(db);requireContact(db,value.customer);
    if(!validDate(value.date))throw validationError('Choose a valid interaction date.');
    if(!channels.includes(value.channel))throw validationError('Choose an interaction channel.');
    if(!String(value.notes||'').trim())throw validationError('Record what was discussed or the outcome.');
    const record={id:uid(),customer:value.customer,date:value.date,channel:value.channel,direction:value.direction||'Inbound',notes:String(value.notes).trim(),createdAt:new Date().toISOString()};
    if(value.followUpDate)validateFollowUp(db,{customer:value.customer,dueDate:value.followUpDate,channel:value.followUpChannel||value.channel,reason:value.followUpReason||'Follow up on conversation'});
    db.interactions.push(record);
    if(value.followUpDate)schedule(db,{customer:value.customer,dueDate:value.followUpDate,channel:value.followUpChannel||value.channel,reason:value.followUpReason||'Follow up on conversation'});
    return record;
  }
  function enquiry(db,value){
    initialize(db);const v=validateContact(value);
    if(!String(v.notes||'').trim())throw validationError('Record what the caller is enquiring about.');
    if(!validDate(v.date))throw validationError('Choose a valid enquiry date.');
    if(v.source&&!sources.includes(v.source))throw validationError('Choose an enquiry source.');
    if(v.channel!==undefined&&!channels.includes(v.channel))throw validationError('Choose an enquiry contact method.');
    const existing=contactByPhone(db,v.phone);
    if(v.followUpDate){if(!validDate(v.followUpDate))throw validationError('Choose a valid follow-up date.');if(existing?.doNotContact)throw validationError('This existing contact is marked do not contact. Leave the follow-up date empty to log an inbound enquiry.');}
    const c=existing||saveContact(db,{...v,notes:'',stage:'New enquiry',acquisition:'Enquiry',type:v.type||'Individual',consent:v.consent||'No',interval:v.interval||30});
    if(existing){
      if(!c.source&&v.source){c.source=v.source;c.sourceDetails=v.sourceDetails||'';}
      else if(c.source===v.source&&!c.sourceDetails&&v.sourceDetails)c.sourceDetails=v.sourceDetails;
      if(v.honeyUse)c.honeyUse=v.honeyUse;
    }
    const channel=v.channel||(v.source==='Phone call'?'Call':v.source==='WhatsApp'?'WhatsApp':v.source==='Walk-in'?'In person':'Other');
    const entry=interaction(db,{customer:c.id,date:v.date,channel,direction:'Inbound',notes:v.notes,followUpDate:v.followUpDate,followUpChannel:'Call',followUpReason:'Follow up on enquiry'});
    entry.kind='Enquiry';entry.source=v.source;entry.sourceDetails=v.sourceDetails||'';entry.honeyUse=v.honeyUse||'';
    return c;
  }
  function completeFollowUp(db,id,value){
    initialize(db);const f=db.followUps.find(f=>f.id===id);if(!f||f.status!=='Open')throw validationError('This follow-up is no longer open.');
    const record=interaction(db,{...value,customer:f.customer,channel:value.channel||f.channel,direction:value.direction||'Outbound'});
    f.status='Completed';f.completedAt=new Date().toISOString();f.outcome=record.notes;return f;
  }
  function feedback(db,value){
    initialize(db);requireContact(db,value.customer);
    const rating=value.rating===''||value.rating===undefined?null:Number(value.rating);
    if(rating!==null&&(!Number.isInteger(rating)||rating<1||rating>5))throw validationError('Choose a rating from 1 to 5, or leave it unrated.');
    if(!validDate(value.date))throw validationError('Choose a valid feedback date.');
    if(!String(value.notes||'').trim())throw validationError('Record the customer feedback.');
    if(value.orderId&&!db.sales.some(s=>s.id===value.orderId&&s.customer===value.customer))throw validationError('Choose an order belonging to this customer.');
    if(!['Product','Delivery','Service','Other'].includes(value.category))throw validationError('Choose a feedback category.');
    if(value.followUpDate)validateFollowUp(db,{customer:value.customer,dueDate:value.followUpDate,channel:'Call',reason:'Follow up on '+value.category.toLowerCase()+' feedback'});
    const f={id:uid(),customer:value.customer,orderId:value.orderId||'',rating,category:value.category,date:value.date,notes:String(value.notes).trim(),status:'Open',createdAt:new Date().toISOString()};
    db.feedback.push(f);
    if(value.followUpDate)schedule(db,{customer:value.customer,dueDate:value.followUpDate,channel:'Call',reason:'Follow up on '+value.category.toLowerCase()+' feedback'});
    return f;
  }
  function resolveFeedback(db,id,resolution){const f=(db.feedback||[]).find(f=>f.id===id);if(!f)throw validationError('Feedback not found.');if(!String(resolution||'').trim())throw validationError('Record how the feedback was handled.');f.status='Resolved';f.resolution=String(resolution).trim();f.resolvedAt=new Date().toISOString();return f;}
  function queue(db,on=day()){
    return (db.followUps||[]).filter(f=>f.status==='Open').map(f=>({...f,contact:db.customers.find(c=>c.id===f.customer)})).filter(f=>f.contact).sort((a,b)=>a.dueDate.localeCompare(b.dueDate));
  }
  function summary(db,on=day()){
    const customers=db.customers.filter(c=>stage(db,c)==='Customer'),enquiries=db.customers.filter(c=>!['Customer','Closed'].includes(stage(db,c)));
    const converted=db.customers.filter(c=>c.acquisition==='Enquiry'&&db.sales.some(s=>s.customer===c.id&&!['Draft','Cancelled','Returned'].includes(s.status)));
    const acquired=db.customers.filter(c=>c.acquisition==='Enquiry');
    const rated=(db.feedback||[]).filter(f=>Number.isInteger(f.rating));
    return {customers:customers.length,enquiries:enquiries.length,converted:converted.length,acquired:acquired.length,
      conversion:acquired.length?Math.round(converted.length/acquired.length*100):null,
      repeat:customers.filter(c=>metrics(db,c,on).purchaseDays>1).length,
      refillDue:customers.filter(c=>!c.doNotContact&&metrics(db,c,on).refillDue).length,
      dueFollowUps:queue(db,on).filter(f=>f.dueDate<=on&&!f.contact.doNotContact).length,
      openFeedback:(db.feedback||[]).filter(f=>f.status==='Open').length,
      rating:rated.length?(rated.reduce((n,f)=>n+f.rating,0)/rated.length).toFixed(1):null};
  }
  function exportRows(db,kind){
    const cName=id=>db.customers.find(c=>c.id===id)?.name||'Unknown';
    if(kind==='customers'||kind==='enquiries')return [['Name','Phone','Stage','Source','Source details','Honey uses','Location','Preferred contact','Do not contact','Marketing consent','Created at','Completed purchases','Average days between purchase dates','Last purchase','Next expected purchase','Delivered sales GHS','Notes'],...db.customers.filter(c=>kind!=='enquiries'||!['Customer','Closed'].includes(stage(db,c))).map(c=>{const m=metrics(db,c);return [c.name,c.phone,stage(db,c),c.source,c.sourceDetails,c.honeyUse,c.location,c.preferredChannel,c.doNotContact?'Yes':'No',c.consent||'No',c.createdAt,m.purchases,m.averageDays,m.lastPurchase,m.nextExpected,m.deliveredSales,c.notes];})];
    if(kind==='followups')return [['Customer','Phone','Due date','Reason','Channel','Status','Outcome','Completed at'],...(db.followUps||[]).map(f=>[cName(f.customer),db.customers.find(c=>c.id===f.customer)?.phone,f.dueDate,f.reason,f.channel,f.status,f.outcome,f.completedAt])];
    if(kind==='feedback')return [['Customer','Date','Order','Category','Rating out of 5','Feedback','Status','Resolution','Resolved at'],...(db.feedback||[]).map(f=>[cName(f.customer),f.date,f.orderId,f.category,f.rating,f.notes,f.status,f.resolution,f.resolvedAt])];
    throw validationError('Unknown customer export.');
  }
  function validateRecords(db){
    initialize(db);
    for(const f of db.followUps){requireContact(db,f.customer);if(!validDate(f.dueDate)||!['Open','Completed','Cancelled'].includes(f.status)||!channels.includes(f.channel)||!String(f.reason||'').trim())throw validationError('Invalid follow-up record.');}
    for(const i of db.interactions){requireContact(db,i.customer);if(!validDate(i.date)||!channels.includes(i.channel)||!String(i.notes||'').trim())throw validationError('Invalid interaction record.');}
    for(const f of db.feedback){requireContact(db,f.customer);if(!validDate(f.date)||!['Open','Resolved'].includes(f.status)||!['Product','Delivery','Service','Other'].includes(f.category)||!String(f.notes||'').trim()||(f.rating!==null&&(!Number.isInteger(f.rating)||f.rating<1||f.rating>5)))throw validationError('Invalid feedback record.');if(f.orderId&&!db.sales.some(s=>s.id===f.orderId&&s.customer===f.customer))throw validationError('Feedback order does not belong to this customer.');}
    return db;
  }
  return {stages,channels,sources,uid,day,validDate,addDays,initialize,normalizePhone,locationLink,stage,metrics,saveContact,schedule,interaction,enquiry,completeFollowUp,feedback,resolveFeedback,queue,summary,exportRows,validateRecords};
});
