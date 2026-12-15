let selectedCustomerId='',customerSearch='';
function crmText(name,label,value='',required=false){return `<label for="field-${name}">${label}</label><textarea id="field-${name}" name="${name}" ${required?'required':''}>${esc(value)}</textarea>`}
function crmSelect(name,label,items,value){return `<label for="field-${name}">${label}</label><select id="field-${name}" name="${name}">${items.map(o=>{const [id,text]=Array.isArray(o)?o:[o,o];return `<option value="${esc(id)}" ${String(id)===String(value)?'selected':''}>${esc(text)}</option>`}).join('')}</select>`}
function crmForm(title,body,callback){if($('modal').open)$('modal').close();form(title,body,value=>{try{return callback(value)}catch(error){alert(error.message);return false}})}
function focusCustomer(id){selectedCustomerId=id;page='Customers';tab='Profile';filter='All';globalThis.scrollTo?.(0,0)}
function profile(id){focusCustomer(id);if($('modal').open)$('modal').close();render()}
function customerOptions(){return db.customers.map(c=>[c.id,c.name+' · '+(c.phone||'No phone')])}
function customerDiscoveryFields(c={}){return crmSelect('source','How did they hear about us?',[['','Not recorded'],...CRM.sources],c.source||'')+
  field('sourceDetails','Source details (optional — referrer, platform or event)','text',c.sourceDetails||'')+
  crmText('honeyUse','What do they use honey for? (optional)',c.honeyUse||'')+'<p class="muted">For example: tea and drinks, cooking, baking, wellness, skincare, gifts or resale. Record all uses they mention.</p>'}
function locationField(value=''){return field('map','Delivery location','text',value)+`<div class="actions"><button type="button" class="text-button" onclick="LocationShare.help()">Get location from WhatsApp</button><button type="button" class="text-button" onclick="pasteLocation()">Paste link or coordinates</button></div><div id="location-share-help" class="booking-card" hidden></div><p class="muted">Open the WhatsApp pin in Maps, then Share → Focus Honey.</p>`;}
async function pasteLocation(){try{const value=await navigator.clipboard.readText();$('field-map').value=CRM.locationLink(value);notice('Location link added.');}catch{notice('Paste the copied WhatsApp location into the location link field.');$('field-map').focus();}}
function addCustomer(id){
  const c=db.customers.find(c=>c.id===id)||{};
  crmForm(id?'Edit contact':'New customer',field('name','Full name','text',c.name||'',true)+field('phone','Phone number','tel',c.phone||'',true)+
    field('location','Area or address (optional)','text',c.location||'')+locationField(c.map||'')+
    `<details class="optional-fields"><summary>More customer details <span>optional</span></summary>`+crmSelect('type','Customer type',['Individual','Business','Distributor'],c.type||'Individual')+
    crmSelect('stage','Relationship stage',CRM.stages,id?CRM.stage(db,c):'Customer')+
    customerDiscoveryFields(c)+
    crmSelect('preferredChannel','Preferred contact method',['Call','WhatsApp','SMS'],c.preferredChannel||'WhatsApp')+
    field('interval','Usual refill interval (days)','number',c.interval||30)+field('birthday','Birthday (optional)','date',c.birthday||'')+
    crmSelect('consent','Opted in to marketing messages',['No','Yes'],c.consent||'No')+
    crmSelect('doNotContact','Do not contact',['No','Yes'],c.doNotContact?'Yes':'No')+
    crmText('notes','Preferences and profile notes',c.notes||'')+'</details>',async v=>{const result=await runCommand('customer.save',{id,values:v});focusCustomer(result.customerId)});
}
function logEnquiry(){
  crmForm('Log a new enquiry','<p>Capture the caller now, then follow up. An existing phone number keeps the same profile and history.</p>'+
    field('name','Caller name','text','',true)+field('phone','Phone number','tel','',true)+
    crmSelect('channel','Enquiry received via',CRM.channels,'Call')+customerDiscoveryFields()+field('location','Location (optional)')+
    field('date','Enquiry date','date',today(),true)+crmText('notes','What are they interested in?','',true)+
    field('followUpDate','Follow-up date (optional)','date',CRM.addDays(today(),2))+
    crmSelect('consent','Opted in to marketing messages',['No','Yes'],'No'),async v=>{const result=await runCommand('enquiry.create',{values:v});focusCustomer(result.customerId)});
}
function contact(id,purpose='checkin'){
  const c=db.customers.find(c=>c.id===id);if(!c)return;
  if(c.doNotContact){alert('This contact is marked do not contact. Update their preference in the profile first.');return}
  if($('modal').open)$('modal').close();
  const first=c.name.split(' ')[0],m=CRM.metrics(db,c);
  const message=purpose==='feedback'?`Hi ${first}, thank you for choosing Focus Honey. How was your honey and delivery experience? Please reply with a rating from 1 to 5 and any feedback. We'd love to hear from you.`:
    CRM.stage(db,c)!=='Customer'?`Hi ${first}, thanks for enquiring about Focus Honey. Is there anything else you'd like to know, or can we help you with your first order?`:
    m.refillDue?`Hi ${first}, how is your honey holding up? Let us know if you're ready for a refill. We're happy to help.`:
    `Hi ${first}, just checking in from Focus Honey. How are you finding your honey? Please let us know if we can help with anything.`;
  $('modal').innerHTML=`<h2>${purpose==='feedback'?'Request feedback':'Reach out'} · ${esc(c.name)}</h2><p>${esc(c.phone)} · Prefers ${esc(c.preferredChannel||'WhatsApp')}</p><label for="individualMessage">Message</label><textarea id="individualMessage" rows="6">${esc(message)}</textarea><div class="actions crm-spaced">${btn('WhatsApp',`sendIndividual('${id}','WhatsApp')`,true)}${btn('SMS',`sendIndividual('${id}','SMS')`)}${btn('Call',`callCustomer('${id}')`)}</div><p class="muted">Opens your messaging or calling app. After the conversation, log the outcome or record the feedback here.</p><div class="actions">${btn('Log conversation',`logConversation('${id}')`)}${btn('Record feedback',`addFeedback('${id}')`)}${btn('Schedule follow-up',`scheduleFollowUp('${id}')`)}${btn('Close','modal.close()')}</div>`;
  $('modal').showModal();
}
function callCustomer(id){const c=db.customers.find(c=>c.id===id);if(!c?.phone){alert('Add a phone number to this profile first.');return}if(c.doNotContact){alert('This contact is marked do not contact.');return}location.href='tel:+'+CRM.normalizePhone(c.phone)}
function scheduleFollowUp(id){
  if(!db.customers.length){addCustomer();return}
  crmForm('Schedule follow-up',crmSelect('customer','Contact',customerOptions(),id)+field('dueDate','Follow-up date','date',CRM.addDays(today(),1),true)+
    crmSelect('channel','Contact method',['Call','WhatsApp','SMS','In person','Other'],'Call')+crmText('reason','Reason for following up','',true),v=>runCommand('followup.create',{values:v}));
}
function logConversation(id,followUpId){
  const f=db.followUps.find(f=>f.id===followUpId);
  crmForm(f?'Complete follow-up':'Log conversation',crmSelect('customer','Contact',customerOptions(),id)+field('date','Conversation date','date',today(),true)+
    crmSelect('channel','Contact method',CRM.channels,f?.channel||'Call')+crmSelect('direction','Direction',['Inbound','Outbound'],f?'Outbound':'Inbound')+
    crmText('notes','Conversation or outcome','',true)+field('followUpDate','Next follow-up date (optional)','date')+field('followUpReason','Next follow-up reason (optional)'),v=>{
      return runCommand(f?'followup.complete':'interaction.create',{id:f?.id,values:v});
    });
  if(f)$('field-customer').disabled=true;
}
function cancelFollowUp(id){const f=db.followUps.find(f=>f.id===id);if(!f)return;crmForm('Cancel follow-up',crmText('reason','Why is this follow-up no longer needed?','',true),v=>runCommand('followup.cancel',{id,values:v}))}
function addFeedback(id){
  if(!db.customers.length){addCustomer();return}
  id=id||db.customers[0]?.id;
  crmForm('Record customer feedback',crmSelect('customer','Contact',customerOptions(),id)+field('date','Feedback date','date',today(),true)+
    crmSelect('orderId','Related order (optional)',[['','General feedback'],...db.sales.filter(s=>s.customer===id).map(s=>[s.id,s.id+' · '+s.name])],'')+
    crmSelect('rating','Rating',[['','Not rated'],[5,'5 / 5 · Excellent'],[4,'4 / 5 · Good'],[3,'3 / 5 · Okay'],[2,'2 / 5 · Poor'],[1,'1 / 5 · Very poor']],'')+
    crmSelect('category','Category',['Product','Delivery','Service','Other'],'Product')+crmText('notes','Customer feedback','',true)+
    field('followUpDate','Follow-up date (optional)','date'),v=>runCommand('feedback.create',{values:v}));
  $('field-customer').onchange=()=>{
    const selected=$('field-customer').value;
    $('field-orderId').innerHTML=`<option value="">General feedback</option>`+db.sales.filter(s=>s.customer===selected).map(s=>`<option value="${esc(s.id)}">${esc(s.id+' · '+s.name)}</option>`).join('');
  };
}
function resolveCustomerFeedback(id){crmForm('Resolve feedback',crmText('resolution','How was this handled?','',true),v=>runCommand('feedback.resolve',{id,values:v}))}
function updateEnquiryStage(id){const c=db.customers.find(c=>c.id===id);crmForm('Update enquiry',crmSelect('stage','Stage',CRM.stages,CRM.stage(db,c)),v=>runCommand('customer.stage',{id,values:v}))}
function crmContactActions(c){return `<div class="actions">${btn('View profile',`profile('${c.id}')`)}${c.doNotContact?'<span class="badge">Do not contact</span>':btn('Reach out',`contact('${c.id}')`)}</div>`}
function customerSearchForm(){return `<form class="crm-search" onsubmit="event.preventDefault();customerSearch=document.getElementById('customer-search').value.trim();render()"><label class="sr-only" for="customer-search">Search contacts, sources or honey uses</label><input id="customer-search" type="search" placeholder="Search contacts, sources or honey uses" value="${esc(customerSearch)}"><button type="submit">Search</button>${customerSearch?btn('Clear',"customerSearch='';render()") :''}</form>`}
function matchesContact(c){const text=[c.name,c.phone,c.location,c.notes,c.source,c.sourceDetails,c.honeyUse].join(' ').toLowerCase();return !customerSearch||text.includes(customerSearch.toLowerCase())||CRM.normalizePhone(c.phone).includes(CRM.normalizePhone(customerSearch)||'no-phone-search')}
function crmFilter(items){return `<div class="tabs filter-tabs">${items.map(value=>`<button class="${filter===value?'active':''}" onclick="filter='${value}';render()">${typeof orderStatus==='function'?orderStatus(value):value}</button>`).join('')}</div>`}
function customerWorkspace(){
  if(tab==='Profile')return customerProfile();
  const stats=CRM.summary(db);
  let html=header('Customers','Acquisition, relationships and repeat business.',btn('+ Log enquiry','logEnquiry()',true)+btn('+ Customer','addCustomer()'))+
    `<div class="cards">${card('Open enquiries',stats.enquiries)}${card('Follow-ups due',stats.dueFollowUps)}${card('Repeat customers',stats.repeat)}${card('Open feedback',stats.openFeedback)}</div>`+
    `<div class="crm-spaced">${tabs(['Directory','Enquiries','Follow-ups','Feedback'])}</div>`;
  if(tab==='Follow-ups')return html+followUpsView();
  if(tab==='Feedback')return html+feedbackView();
  html+=customerSearchForm();
  if(tab==='Enquiries'){
    html+=crmFilter(['All','New enquiry','Contacted','Interested','Closed']);
    const leads=db.customers.filter(c=>CRM.stage(db,c)!=='Customer'&&matchesContact(c)&&(filter==='All'||CRM.stage(db,c)===filter));
    return html+panel('Enquiry pipeline',leads.map(c=>{
      const follow=CRM.queue(db).find(f=>f.customer===c.id);
      return row(esc(c.name),`${esc(c.phone)} · ${esc(c.source||'Source not recorded')}<br>${esc(CRM.stage(db,c))} · ${follow?'Follow up '+esc(follow.dueDate):'No follow-up scheduled'}`,`<div class="actions">${crmContactActions(c)}${btn('Update stage',`updateEnquiryStage('${c.id}')`)}</div>`);
    }).join(''));
  }
  html+=crmFilter(['All','Customers','Repeat customers','Due for refill','Needs follow-up','Do not contact','Individual','Business','Distributor']);
  return html+panel('Contact directory',db.customers.filter(c=>{
    const m=CRM.metrics(db,c);return matchesContact(c)&&(filter==='All'||filter==='Customers'&&CRM.stage(db,c)==='Customer'||filter==='Repeat customers'&&m.purchaseDays>1||filter==='Due for refill'&&m.refillDue||filter==='Needs follow-up'&&CRM.queue(db).some(f=>f.customer===c.id&&f.dueDate<=today())||filter==='Do not contact'&&c.doNotContact||['Individual','Business','Distributor'].includes(filter)&&c.type===filter);
  }).map(c=>{
    const m=CRM.metrics(db,c);
    return row(esc(c.name),`${esc(c.phone||'No phone')} · ${esc(c.location||'No location')}<br>${esc(CRM.stage(db,c))} · ${esc(m.segment)}${m.averageDays?' · Every '+m.averageDays+' days on average':''}${m.nextExpected?' · Next expected '+m.nextExpected:''}`,crmContactActions(c));
  }).join(''));
}
function customerProfile(){
  const c=db.customers.find(c=>c.id===selectedCustomerId);if(!c)return header('Customer profile','Select a contact to see their history.',btn('Contact directory',"go('Customers')"));
  const m=CRM.metrics(db,c),followups=db.followUps.filter(f=>f.customer===c.id),feedback=db.feedback.filter(f=>f.customer===c.id),interactions=db.interactions.filter(i=>i.customer===c.id);
  const actions=btn('Back',"go('Customers')")+btn('Edit profile',`addCustomer('${c.id}')`)+btn('New order',`sale('${c.id}')`,true);
  const info=`<dl class="crm-details"><div><dt>Phone</dt><dd>${esc(c.phone||'Not recorded')}</dd></div><div><dt>Location</dt><dd>${esc(c.location||'Not recorded')}</dd></div><div><dt>Stage</dt><dd>${esc(CRM.stage(db,c))}</dd></div><div><dt>How they heard about us</dt><dd>${esc(c.source||'Not recorded')}</dd></div><div><dt>Source details</dt><dd>${esc(c.sourceDetails||'Not recorded')}</dd></div><div><dt>Honey uses</dt><dd class="crm-notes">${esc(c.honeyUse||'Not recorded')}</dd></div><div><dt>Preferred contact</dt><dd>${esc(c.preferredChannel||'WhatsApp')}</dd></div><div><dt>Marketing opt-in</dt><dd>${esc(c.consent||'No')}</dd></div><div><dt>Contact preference</dt><dd>${c.doNotContact?'Do not contact':'Contact allowed'}</dd></div><div><dt>Birthday</dt><dd>${esc(c.birthday||'Not recorded')}</dd></div></dl>${c.map&&/^https?:\/\//i.test(c.map)?`<a href="${esc(c.map)}" target="_blank" rel="noopener">Open delivery map</a>`:''}${c.notes?`<p class="crm-notes">${esc(c.notes)}</p>`:''}`;
  const frequency=row('Last purchase',m.lastPurchase||'No completed purchases')+row('Average frequency',m.averageDays?'Every '+m.averageDays+' days across '+m.purchaseDays+' purchase dates':'Needs at least two separate purchase dates')+row('Next expected purchase',(m.nextExpected||'No estimate yet')+(m.nextExpected?' ? '+m.confidence:''))+row('Last outbound contact',m.lastContact||'Not recorded')+(m.hasOpenOrder?row('Outreach','Refill suggestion paused while an order is open'):'')+row('Favourite product',esc(m.favourite||'No completed purchases'))+row('Relationship',esc(m.segment))+(!m.purchases?'<p class="muted">Buying patterns will appear after completed deliveries.</p>':m.averageDays?'':`<p class="muted">With one purchase date, the next date uses the usual ${Number(c.interval)||30}-day interval. Estimates are a guide.</p>`);
  const timeline=[...interactions.map(i=>({date:i.date,title:(i.kind==='Enquiry'?'Enquiry':'Conversation')+' · '+i.channel,notes:i.notes,meta:i.direction||'Inbound'})),...feedback.map(f=>({date:f.date,title:'Feedback · '+f.category,notes:f.notes,meta:f.status+(f.rating?' · '+f.rating+'/5':'')}))].sort((a,b)=>b.date.localeCompare(a.date));
  return header(esc(c.name),esc(c.type||'Individual')+' · '+esc(CRM.stage(db,c)),actions)+
    `<div class="customer-basics"><span>${esc(c.phone||'No phone')}</span><span>${esc(c.location||'No location yet')}</span><span>${m.purchases} completed purchases</span><span>${money(m.outstanding)} outstanding</span></div>`+
    panel('Orders',db.sales.filter(s=>s.customer===c.id).slice().reverse().map(orderRow).join(''),'No orders yet. Create their first order above.')+
    `<div class="actions crm-spaced">${c.doNotContact?'':btn('Reach out',`contact('${c.id}')`)}${btn('Log conversation',`logConversation('${c.id}')`)}${btn('Schedule follow-up',`scheduleFollowUp('${c.id}')`)}${btn('Record feedback',`addFeedback('${c.id}')`)}</div>`+
    (followups.length?panel('Follow-ups',followups.sort((a,b)=>a.dueDate.localeCompare(b.dueDate)).map(f=>followUpRow(f)).join('')):'')+
    (feedback.length?panel('Feedback',feedback.slice().reverse().map(f=>feedbackRow(f,false)).join('')):'')+
    (timeline.length?`<details class="panel"><summary>Conversations & feedback history</summary>${timeline.map(i=>row(esc(i.title),`${esc(i.date)} · ${esc(i.meta)}<div class="crm-notes">${esc(i.notes)}</div>`)).join('')}</details>`:'')+
    `<details class="panel"><summary>Customer details</summary><div class="crm-spaced">${info}</div></details><details class="panel"><summary>Buying patterns & refill estimate</summary>${frequency}</details>`;
}
function followUpRow(f){
  const c=db.customers.find(c=>c.id===f.customer);if(!c)return '';
  return row(esc(c.name)+' · '+esc(f.reason),`${esc(f.dueDate)} · ${esc(f.channel)} · ${esc(f.status)}${f.status==='Open'&&f.dueDate<today()?' · Overdue':''}${c.doNotContact?' · Do not contact':''}${f.outcome?'<div class="crm-notes">'+esc(f.outcome)+'</div>':''}`,`<div class="actions">${btn('Profile',`profile('${c.id}')`)}${f.status==='Open'?`${c.doNotContact?'':btn('Reach out',`contact('${c.id}')`)}${btn('Log outcome',`logConversation('${c.id}','${f.id}')`)}${btn('Cancel follow-up',`cancelFollowUp('${f.id}')`)}`:''}</div>`);
}
function followUpsView(){return `<div class="actions crm-spaced">${btn('+ Follow-up','scheduleFollowUp()',true)}</div>`+crmFilter(['All','Due today','Overdue','Upcoming','Completed','Cancelled'])+panel('Follow-up queue',db.followUps.filter(f=>filter==='All'?f.status==='Open':filter==='Completed'||filter==='Cancelled'?f.status===filter:f.status==='Open'&&(filter==='Due today'?f.dueDate===today():filter==='Overdue'?f.dueDate<today():f.dueDate>today())).sort((a,b)=>a.dueDate.localeCompare(b.dueDate)).map(f=>followUpRow(f)).join(''))}
function feedbackRow(f,showName=true){return row((showName?customerName(f.customer)+' · ':'')+esc(f.category)+(f.rating?' · '+f.rating+'/5':''),`${esc(f.date)} · ${esc(f.status)}${f.orderId?' · '+esc(f.orderId):''}<div class="crm-notes">${esc(f.notes)}</div>${f.resolution?'<div class="crm-resolution">Resolution: '+esc(f.resolution)+'</div>':''}`,`<div class="actions">${showName?btn('Profile',`profile('${f.customer}')`):''}${f.status==='Open'?btn('Resolve',`resolveCustomerFeedback('${f.id}')`):''}</div>`)}
function feedbackView(){return `<div class="actions crm-spaced">${btn('+ Record feedback','addFeedback()',true)}</div>`+crmFilter(['All','Open','Resolved','Low ratings'])+panel('Customer feedback',db.feedback.filter(f=>filter==='All'||filter==='Low ratings'&&f.rating&&f.rating<=2||f.status===filter).slice().reverse().map(f=>feedbackRow(f)).join(''))}
function retentionHome(){
  const stats=CRM.summary(db),due=CRM.queue(db).filter(f=>f.dueDate<=today()),refills=db.customers.filter(c=>!c.doNotContact&&CRM.metrics(db,c).refillDue);
  return panel('Acquisition & retention',`<div class="cards">${card('Open enquiries',stats.enquiries)}${card('Follow-ups due',stats.dueFollowUps)}${card('Repeat customers',stats.repeat)}${card('Feedback to address',stats.openFeedback)}</div><div class="actions crm-spaced">${btn('+ Log enquiry','logEnquiry()',true)}${btn('Follow-up queue',"go('Customers','Follow-ups')")}${btn('Customer feedback',"go('Customers','Feedback')")}</div>`)+
    panel('People to follow up',due.slice(0,8).map(f=>followUpRow(f)).join('')+(refills.length?`<h3>Refills to check</h3>`+refills.slice(0,5).map(c=>row(esc(c.name),'Expected purchase '+CRM.metrics(db,c).nextExpected,crmContactActions(c))).join(''):''));
}
function crmReportsPanel(){const s=CRM.summary(db);return panel('Acquisition & retention · current snapshot',`<div class="cards">${card('Open enquiries',s.enquiries)}${card('Enquiry conversions',s.converted)}${card('Repeat customers',s.repeat)}${card('Average feedback',s.rating===null?'—':s.rating+' / 5')}</div><p class="report-note">${s.conversion===null?'No acquisition history recorded yet.':s.conversion+'% of contacts first logged as enquiries now have an order.'} Repeat customers have purchases on at least two separate dates. These are all-time customer metrics.</p><div class="actions">${['customers','enquiries','followups','feedback'].map(kind=>btn(kind==='followups'?'Follow-ups CSV':kind[0].toUpperCase()+kind.slice(1)+' CSV',`downloadFile('/api/crm/${kind}.csv','Focus-Honey-${kind}.csv')`)).join('')}</div>`)}
