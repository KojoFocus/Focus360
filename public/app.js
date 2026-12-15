const $=id=>document.getElementById(id);
const today=()=>new Date().toISOString().slice(0,10);
const money=n=>'GH₵'+Number(n||0).toLocaleString('en-GH',{minimumFractionDigits:2,maximumFractionDigits:2});
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let db={customers:[],sales:[],products:[],batches:[],moves:[],payments:[],inspections:[],suppliers:[],expenses:[],campaigns:[],interactions:[],followUps:[],feedback:[],stockMovements:[],settings:{lead:3},audit:[],_version:0};
let currentUser=null,page='Home',tab='',filter='All';
const pendingCommands=new Map();
function btn(label,handler,primary=false){return `<button ${primary?'class="primary"':''} onclick="${esc(handler)}">${label}</button>`}
function header(title,subtitle='',actions=''){return `<div class="top"><div><h1>${title}</h1>${subtitle?`<p>${subtitle}</p>`:''}</div>${actions?`<div class="actions">${actions}</div>`:''}</div>`}
function detailsPanel(title,body){return `<details class="panel"><summary>${title}</summary><div class="details-body">${body}</div></details>`;}
function moreActions(body){return `<details class="more-actions"><summary>More</summary><div class="actions">${body}</div></details>`;}
function card(label,value){return `<div class="card"><small>${label}</small><div class="value">${value}</div></div>`}
function row(title,subtitle,actions=''){return `<div class="row"><div><strong>${title}</strong><div class="muted">${subtitle}</div></div>${actions}</div>`}
function panel(title,body,empty='Nothing to follow up here yet.'){return `<section class="panel"><h2>${title}</h2>${body||`<div class="empty">${empty}</div>`}</section>`}
function tabs(items){return `<div class="tabs">${items.map((item,i)=>`<button class="${tab===item||!tab&&i===0?'active':''}" onclick="go('${page}','${item}')">${item}</button>`).join('')}</div>`}
function field(name,label,type='text',value='',required=false){return `<label for="field-${name}">${label}</label><input id="field-${name}" name="${name}" type="${type}" ${type==='number'?'step="any"':''} value="${esc(value)}" ${required?'required':''}>`}
function select(name,label,items){return `<label for="field-${name}">${label}</label><select id="field-${name}" name="${name}">${items.map(item=>{const [value,text]=Array.isArray(item)?item:[item,item];return `<option value="${esc(value)}">${esc(text)}</option>`}).join('')}</select>`}
function go(next,nextTab=''){page=next;tab=nextTab;filter='All';render();globalThis.scrollTo?.(0,0)}
function notice(message){let node=$('app-notice');if(!node)return;node.textContent=message;node.hidden=false;setTimeout(()=>{node.hidden=true},5000)}
function form(title,body,submit,options={}){
  if($('modal').open)$('modal').close();
  const label=options.submitLabel||'Save';
  $('modal').innerHTML=`<h2>${title}</h2><form id="form">${body}<p id="form-error" class="form-error" role="alert"></p><div id="form-actions" class="actions crm-spaced">${options.actions||''}<button id="form-submit" class="primary" type="submit">${esc(label)}</button><button type="button" onclick="modal.close()">Cancel</button></div></form>`;
  $('modal').showModal();
  $('form').onsubmit=async event=>{
    event.preventDefault();const button=$('form-submit');if(button.disabled)return;
    const errorNode=$('form-error'),values=Object.fromEntries(new FormData(event.target)),buttons=[...event.target.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);button.textContent='Saving…';errorNode.textContent='';
    try{const result=await submit(values);if(result!==false){$('modal').close();render();notice(typeof deviceState!=='undefined'&&deviceState?.queue.length?'Saved on this device. Waiting to sync.':'Saved.');options.afterSave?.(result);}}
    catch(error){errorNode.textContent=error.message;}
    finally{buttons.forEach(b=>b.disabled=false);button.textContent=label;}
  };
}
async function runCommand(action,payload){
  if(typeof saveOnDevice==='function')return saveOnDevice(action,payload);
  const key=JSON.stringify({action,payload,version:db._version});
  let command=pendingCommands.get(key);
  if(!command){command={action,payload,version:db._version,requestId:crypto.randomUUID()};pendingCommands.set(key,command);}
  let response;
  try{response=await fetch('/api/commands',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(command)});}catch{throw Error('Connection interrupted. Your entries are still here. Try saving again.');}
  const result=await response.json();
  if(response.status===401){location.href='/login';throw Error('Please sign in again.');}
  if(!response.ok){pendingCommands.delete(key);if(response.status===409){const latest=await fetch('/api/data');if(latest.ok){db=CRM.initialize(await latest.json());render();}}throw Error(result.error||'The change could not be saved.');}
  pendingCommands.delete(key);db=CRM.initialize(result.data);render();return result.result;
}
async function quickCommand(action,payload){try{await runCommand(action,payload);notice(typeof deviceState!=='undefined'&&deviceState?.queue.length?'Saved on this device. Waiting to sync.':'Saved.');}catch(error){notice(error.message)}}
async function bootstrap(){
  if(typeof startWorkspace==='function')return startWorkspace();
  try{
    const me=await fetch('/api/auth/me'),auth=await me.json();if(!me.ok)throw Error(auth.error||'Could not connect.');if(!auth.user){location.replace('/login');return;}currentUser=auth.user;
    const response=await fetch('/api/data');if(!response.ok)throw Error('Could not load your workspace.');db=CRM.initialize(await response.json());render();
    const footer=document.querySelector('aside .foot');if(footer)footer.innerHTML=`${esc(currentUser.name)}<br>${btn('Sign out','signOut()')}`;
  }catch(error){$('main').innerHTML=header('Workspace unavailable',esc(error.message),btn('Try again','bootstrap()',true));}
}
async function signOut(){try{if(typeof offlineEngine!=='undefined'&&offlineEngine){const saved=await offlineEngine.raw();if(saved?.queue.length)throw Error('Sync or resolve pending entries before signing out.');}const response=await fetch('/api/auth/logout',{method:'POST'});if(!response.ok&&response.status!==401)throw Error('Could not sign out. Try again.');if(typeof offlineEngine!=='undefined'&&offlineEngine){await offlineEngine.clear();deviceChannel?.postMessage({type:'auth'});}if(typeof LocationShare!=='undefined')LocationShare.clear();location.replace('/login');}catch(error){notice(error.message==='Failed to fetch'?'Connect to the internet to sign out safely.':error.message)}}
function prediction(c){return CRM.metrics(db,c).nextExpected}
function due(c){return !c.doNotContact&&CRM.metrics(db,c).refillDue}
function customerName(id){return esc(db.customers.find(c=>c.id===id)?.name||'Walk-in')}
function whatsapp(c,message){if(c.doNotContact){notice('This contact is marked do not contact.');return}window.open('https://wa.me/'+CRM.normalizePhone(c.phone)+'?text='+encodeURIComponent(message),'_blank','noopener')}
function sendChannel(c,message,channel){if(!c?.phone){notice('Add a phone number first.');return}if(c.doNotContact){notice('This contact is marked do not contact.');return}if(channel==='WhatsApp')whatsapp(c,message);else location.href='sms:+'+CRM.normalizePhone(c.phone)+'?body='+encodeURIComponent(message)}
function sendIndividual(id,channel){const message=$('individualMessage').value.trim();if(message)sendChannel(db.customers.find(c=>c.id===id),message,channel)}
function chooseMessage(){if(!db.customers.length){addCustomer();return}form('Choose a contact',select('customer','Customer',customerOptions()),value=>{setTimeout(()=>contact(value.customer),0)})}
function campaign(){form('Campaign draft',field('name','Campaign name','text','',true)+crmText('message','Message','Hi {first_name}, hope you are doing well!',true)+select('audience','Send to',['All opted-in customers','Due for refill','Distributors','By location'])+field('location','Area (for location audience)')+select('channel','Send using',['WhatsApp','SMS'])+`<details class="optional-fields"><summary>Date & repeat</summary>`+field('date','Planned date','date',today(),true)+select('repeat','Repeat preference',['Once','Monthly','Every two months'])+'</details>',values=>runCommand('campaign.create',{values}))}
function preview(id){
  const c=db.campaigns.find(c=>String(c.id)===String(id));
  const recipients=db.customers.filter(x=>x.consent==='Yes'&&!x.doNotContact&&(c.audience==='All opted-in customers'||c.audience==='Due for refill'&&due(x)||c.audience==='Distributors'&&x.type==='Distributor'||c.audience==='By location'&&String(x.location||'').toLowerCase().includes(c.location.toLowerCase())));
  if($('modal').open)$('modal').close();$('modal').innerHTML=`<h2>${esc(c.name)}</h2><p>${recipients.length} opted-in recipients · ${esc(c.channel)}</p>${recipients.map(x=>row(esc(x.name),esc(c.message.replaceAll('{first_name}',x.name.split(' ')[0])),btn('Prepare message',`sendOne('${id}','${x.id}')`))).join('')||'<p>No eligible recipients.</p>'}<p class="muted">Draft only. Messages open in your messaging app for you to send.</p>${btn('Close','modal.close()')}`;$('modal').showModal();
}
function sendOne(id,customer){const campaign=db.campaigns.find(c=>String(c.id)===String(id)),c=db.customers.find(c=>c.id===customer);if(c.consent!=='Yes'||c.doNotContact)return;sendChannel(c,campaign.message.replaceAll('{first_name}',c.name.split(' ')[0]),campaign.channel)}
function requireSyncedDownload(){if(typeof deviceState!=='undefined'&&deviceState?.queue.length)throw Error('Sync pending entries before downloading documents or reports. You can download a pending recovery copy in Sync & device.');if(typeof deviceNetwork!=='undefined'&&deviceNetwork==='offline')throw Error('Connect to the internet to download PDFs and CSV reports.');}
async function downloadFile(url,filename){try{requireSyncedDownload();const response=await fetch(url);if(!response.ok){const error=await response.json();throw Error(error.error||'Download failed.');}const objectUrl=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=objectUrl;link.download=filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(objectUrl),30000);}catch(error){notice(error.message)}}
async function backup(){if(typeof deviceState!=='undefined'&&(deviceState?.queue.length||deviceNetwork==='offline'))return exportDeviceQueue();await downloadFile('/api/data','Focus-Honey-backup-'+today()+'.json')}
function dateTime(value){return value?new Date(value).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'}):'Not recorded'}
function localInput(value){if(!value)return '';const d=new Date(value);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)}
function stampDelivery(name){$('field-'+name).value=localInput(new Date().toISOString());deliveryTimeChanged(name)}
function homeView(){
  const stats=CRM.summary(db),open=db.sales.filter(s=>['Pending','Draft','Confirmed','Out for delivery'].includes(s.status)),outstanding=db.sales.filter(s=>!['Draft','Cancelled','Returned'].includes(s.status)).reduce((n,s)=>n+s.total-s.paid,0);
  const inspection=db.batches.filter(b=>b.status!=='Approved'),followups=CRM.queue(db).filter(f=>f.dueDate<=today()),feedback=db.feedback.filter(f=>f.status==='Open'),refills=db.customers.filter(due);
  const attention=followups.slice(0,4).map(f=>followUpRow(f)).join('')+inspection.slice(0,3).map(b=>row(esc(b.id),esc(b.status),btn('Check batch',`traceBatch('${b.id}')`))).join('');
  return header('Today','',btn('New order','sale()',true))+
    `<div class="cards">${card('Open orders',open.length)}${card('To collect',money(outstanding))}${card('Follow-ups due',stats.dueFollowUps)}</div>`+
    (attention?panel('Needs attention',attention):'')+
    panel('Open orders',open.slice(-5).reverse().map(s=>orderRow(s)).join('')+(open.length>5?btn('All orders',"go('Sales')"):''),'No open orders. Create an order to get started.')+
    (refills.length?detailsPanel('Refills to check · '+refills.length,refills.slice(0,5).map(c=>row(esc(c.name),'Expected '+prediction(c),crmContactActions(c))).join('')):'')+
    (feedback.length?detailsPanel('Feedback to review · '+feedback.length,feedback.slice(0,4).map(f=>feedbackRow(f)).join('')):'');
}
function orderRow(s){
  const payments=db.payments.filter(p=>p.sale===s.id&&p.kind==='Payment');
  const actions=btn('View order',`orderDetail('${s.id}')`)+(payments.length===1?btn('Receipt',`receipt('${s.id}','Receipt','${payments[0].id}')`):payments.length?btn('Receipts',`paymentHistory('${s.id}')`):'');
  return `<article class="order-card"><div><div class="order-card-title"><strong>${customerName(s.customer)}</strong><span class="badge">${esc(orderStatus(s.status))}</span></div><p class="muted">${esc(s.id)} · ${esc(s.date)}</p><p>${esc(s.items?.map(i=>i.name+' × '+i.qty).join(', ')||s.name)}</p><div class="order-card-amount"><strong>${money(s.total)}</strong><span class="muted">${['Cancelled','Returned'].includes(s.status)?'':s.paid>=s.total?'Paid in full':money(s.total-s.paid)+' to collect'}</span></div></div><div class="actions">${actions}</div></article>`;
}
function salesView(){
  let html=header('Orders','',btn('New order','sale()',true))+tabs(['Orders','Deliveries','Receipts','Expenses']);
  if(tab==='Deliveries')return html+deliveryPanel();
  if(tab==='Expenses')return html+panel('Expenses',btn('+ Expense','expenseForm()',true)+db.expenses.slice().reverse().map(e=>row(esc(e.name),esc(e.date),money(e.amount))).join(''));
  if(tab==='Receipts')return html+panel('Payment receipts',db.payments.filter(p=>p.kind==='Payment').slice().reverse().map(p=>row(esc(p.reference),`${esc(p.date)} · ${customerName(db.sales.find(s=>s.id===p.sale)?.customer)} · ${money(p.amount)}`,btn('Receipt PDF',`receipt('${p.sale}','Receipt','${p.id}')`))).join(''),'Record a payment to create a receipt.');
  html+=crmFilter(['All','Draft','Confirmed','Out for delivery','Delivered','Cancelled','Returned']);
  return html+panel(tab==='Invoices'?'Order invoices':'Orders',db.sales.filter(s=>filter==='All'||s.status===filter).slice().reverse().map(orderRow).join(''),'No orders in this view.');
}
function inventoryView(){
  const bulk=db.batches.filter(b=>b.status==='Approved').reduce((n,b)=>n+b.remaining,0),reserved=db.sales.filter(s=>s.status==='Confirmed').reduce((n,s)=>n+s.qty,0),quarantine=db.moves.filter(l=>l.status==='Quarantined').reduce((n,l)=>n+l.remaining,0);
  let html=header('Stock','',btn('Receive honey','receive()',true)+btn('Package honey','pack()'))+tabs(['Stock','Batches','Packaging history']);
  if(tab==='Batches')return html+panel('Batches',db.batches.slice().reverse().map(b=>row(esc(b.id)+' · '+esc(b.supplier),`${b.remaining} L bulk remaining · ${esc(b.status)}`,btn('View batch',`traceBatch('${b.id}')`))).join(''),'Receive honey to add your first batch.');
  if(tab==='Packaging history')return html+panel('Packaging lots',db.moves.slice().reverse().map(l=>row(esc(l.batch)+' · '+esc(db.products[l.product]?.name),`${l.qty} packed · ${l.remaining} unallocated · ${esc(l.status)} · ${esc(l.date)}`,l.status==='Quarantined'?btn('Inspect & release',`releaseReturn('${l.id}')`):'')).join(''));
  const checks=db.batches.filter(b=>b.status!=='Approved');
  return html+panel('Ready to sell',db.products.map(p=>row(esc(p.name),money(p.price),`<strong>${p.stock} containers</strong>`)).join(''))+
    (checks.length?panel('Needs inspection',checks.map(b=>row(esc(b.id),esc(b.status),btn('Check batch',`traceBatch('${b.id}')`))).join('')):'')+
    detailsPanel('Stock totals',row('Approved bulk',bulk+' L')+row('Reserved containers',reserved)+row('Returned in quarantine',quarantine));
}
function moreView(){
  const sections=[['Reports','Sales and downloads',"go('Reports')"],['Messaging','Messages and campaigns',"go('More','Messaging')"],['Suppliers','Supplier contacts',"go('More','Suppliers')"],['Settings','Prices, preferences and backup',"go('More','Settings')"],['Device & sync','Offline access and installation',"go('More','Device & sync')"],['Activity','Recent changes',"go('More','Activity')"]];
  if(!tab)return header('More')+`<div class="page-menu">${sections.map(([name,description,action])=>`<button onclick="${esc(action)}"><strong>${name}</strong><span>${description}</span><span aria-hidden="true">›</span></button>`).join('')}</div>`;
  let html=header(tab,'',btn('Back to More',"go('More')"));
  if(tab==='Device & sync'&&typeof devicePanel==='function')return html+devicePanel();
  if(tab==='Suppliers')return html+panel('Suppliers',btn('+ Supplier','supplierForm()',true)+db.suppliers.map(s=>row(esc(s.name),esc(s.phone)+' · '+esc(s.location))).join(''));
  if(tab==='Settings')return html+panel('Retail pricing',db.products.map((p,i)=>row(esc(p.name),money(p.price),btn('Edit',`editProduct(${i})`))).join(''))+panel('Customer follow-up preferences',row('Refill lead time',db.settings.lead+' days')+row('Usual check-in interval',db.settings.interval+' days')+btn('Edit preferences','preferencesForm()'))+panel('Backup',btn('Download business backup','backup()')+'<p class="muted">Backups contain customer records. Keep them in a private location.</p>');
  if(tab==='Activity')return html+panel('Recent activity',(db.audit||[]).map(a=>row(esc(typeof operationNames!=='undefined'?operationNames[a.action]||a.action:a.action),esc(a.actor)+' · '+dateTime(a.date),a.details?.deletedRecord?btn('View removed record',`auditRecord('${a.id}')`):esc(a.entity||''))).join(''),'Workspace changes will appear here.');
  return html+panel('Reach your customers',`<div class="actions">${btn('Individual message','chooseMessage()',true)}${btn('Campaign draft','campaign()')}</div><p class="muted">Messages open in your own app. Drafts are not sent automatically.</p>`)+panel('Campaign drafts',db.campaigns.map(c=>row(esc(c.name),esc(c.channel)+' · '+esc(c.date),btn('Preview',`preview('${c.id}')`))).join(''));
}
function auditRecord(id){const entry=db.audit.find(a=>a.id===id);if(!entry?.details?.deletedRecord)return;if($('modal').open)$('modal').close();$('modal').innerHTML=`<h2>Removed record</h2><p>${esc(entry.entity)} · ${dateTime(entry.date)}</p><p class="muted">Retained for reference after correcting a mistake.</p><pre class="audit-record">${esc(JSON.stringify(entry.details,null,2))}</pre>${btn('Close','modal.close()')}`;$('modal').showModal();}
function render(){
  if(typeof deviceLocked!=='undefined'&&deviceLocked)return;
  const nav=['Home','Customers','Sales','Inventory','More'];$('nav').innerHTML=nav.map(p=>`<button class="${page===p||p==='More'&&page==='Reports'?'active':''}" ${page===p||p==='More'&&page==='Reports'?'aria-current="page"':''} onclick="go('${p}')">${p==='Home'?'Today':p==='Sales'?'Orders':p==='Inventory'?'Stock':p}</button>`).join('');
  $('main').innerHTML=(typeof deviceBar==='function'?deviceBar():'')+(typeof LocationShare!=='undefined'?LocationShare.banner():'')+(page==='Home'?homeView():page==='Customers'?customerWorkspace():page==='Sales'?salesView():page==='Inventory'?inventoryView():page==='Reports'||page==='More'&&tab==='Reports'?header('Reports','',btn('Back to More',"go('More')"))+reportsView():moreView());
}
