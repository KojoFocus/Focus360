const $=id=>document.getElementById(id);
const today=()=>new Date().toISOString().slice(0,10);
const money=n=>'GH₵'+Number(n||0).toLocaleString('en-GH',{minimumFractionDigits:2,maximumFractionDigits:2});
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let db={customers:[],sales:[],products:[],batches:[],moves:[],payments:[],inspections:[],suppliers:[],expenses:[],campaigns:[],interactions:[],followUps:[],feedback:[],stockMovements:[],settings:{lead:3},audit:[],_version:0};
let currentUser=null,page='Home',tab='',filter='All';
const pendingCommands=new Map();
function btn(label,handler,primary=false){return `<button ${primary?'class="primary"':''} onclick="${esc(handler)}">${label}</button>`}
function header(title,subtitle,actions=''){return `<div class="top"><div><h1>${title}</h1><p style="margin:0">${subtitle}</p></div><div class="actions">${actions}</div></div>`}
function card(label,value){return `<div class="card"><small>${label}</small><div class="value">${value}</div></div>`}
function row(title,subtitle,actions=''){return `<div class="row"><div><strong>${title}</strong><div class="muted">${subtitle}</div></div>${actions}</div>`}
function panel(title,body,empty='Nothing to follow up here yet.'){return `<section class="panel"><h2>${title}</h2>${body||`<div class="empty">${empty}</div>`}</section>`}
function tabs(items){return `<div class="tabs">${items.map(item=>btn(item,`go('${page}','${item}')`)).join('')}</div>`}
function field(name,label,type='text',value='',required=false){return `<label for="field-${name}">${label}</label><input id="field-${name}" name="${name}" type="${type}" ${type==='number'?'step="any"':''} value="${esc(value)}" ${required?'required':''}>`}
function select(name,label,items){return `<label for="field-${name}">${label}</label><select id="field-${name}" name="${name}">${items.map(item=>{const [value,text]=Array.isArray(item)?item:[item,item];return `<option value="${esc(value)}">${esc(text)}</option>`}).join('')}</select>`}
function go(next,nextTab=''){page=next;tab=nextTab;filter='All';render();globalThis.scrollTo?.(0,0)}
function notice(message){let node=$('app-notice');if(!node)return;node.textContent=message;node.hidden=false;setTimeout(()=>{node.hidden=true},5000)}
function form(title,body,submit){
  if($('modal').open)$('modal').close();
  $('modal').innerHTML=`<h2>${title}</h2><form id="form">${body}<p id="form-error" class="form-error" role="alert"></p><div class="actions crm-spaced"><button id="form-submit" class="primary" type="submit">Save</button><button type="button" onclick="modal.close()">Cancel</button></div></form>`;
  $('modal').showModal();
  $('form').onsubmit=async event=>{
    event.preventDefault();const button=$('form-submit'),errorNode=$('form-error'),values=Object.fromEntries(new FormData(event.target));button.disabled=true;button.textContent='Saving…';errorNode.textContent='';
    try{const result=await submit(values);if(result!==false){$('modal').close();render();notice(typeof deviceState!=='undefined'&&deviceState?.queue.length?'Saved on this device. Waiting to sync.':'Saved.');}}
    catch(error){errorNode.textContent=error.message;}
    finally{button.disabled=false;button.textContent='Save';}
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
async function signOut(){try{if(typeof offlineEngine!=='undefined'&&offlineEngine){const saved=await offlineEngine.raw();if(saved?.queue.length)throw Error('Sync or resolve pending entries before signing out.');}const response=await fetch('/api/auth/logout',{method:'POST'});if(!response.ok&&response.status!==401)throw Error('Could not sign out. Try again.');if(typeof offlineEngine!=='undefined'&&offlineEngine){await offlineEngine.clear();deviceChannel?.postMessage({type:'auth'});}location.replace('/login');}catch(error){notice(error.message==='Failed to fetch'?'Connect to the internet to sign out safely.':error.message)}}
function prediction(c){return CRM.metrics(db,c).nextExpected}
function due(c){return !c.doNotContact&&CRM.metrics(db,c).refillDue}
function customerName(id){return esc(db.customers.find(c=>c.id===id)?.name||'Walk-in')}
function whatsapp(c,message){if(c.doNotContact){notice('This contact is marked do not contact.');return}window.open('https://wa.me/'+CRM.normalizePhone(c.phone)+'?text='+encodeURIComponent(message),'_blank','noopener')}
function sendChannel(c,message,channel){if(!c?.phone){notice('Add a phone number first.');return}if(c.doNotContact){notice('This contact is marked do not contact.');return}if(channel==='WhatsApp')whatsapp(c,message);else location.href='sms:+'+CRM.normalizePhone(c.phone)+'?body='+encodeURIComponent(message)}
function sendIndividual(id,channel){const message=$('individualMessage').value.trim();if(message)sendChannel(db.customers.find(c=>c.id===id),message,channel)}
function chooseMessage(){if(!db.customers.length){addCustomer();return}form('Choose a contact',select('customer','Customer',customerOptions()),value=>{setTimeout(()=>contact(value.customer),0)})}
function campaign(){form('Campaign draft',field('name','Campaign name','text','',true)+select('audience','Audience',['All opted-in customers','Due for refill','Distributors','By location'])+field('location','Location filter (if applicable)')+select('channel','Channel',['WhatsApp','SMS'])+crmText('message','Message','Hi {first_name}, hope you are doing well!',true)+field('date','Planned date','date',today(),true)+select('repeat','Repeat preference',['Once','Monthly','Every two months']),values=>runCommand('campaign.create',{values}))}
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
function stampDelivery(name){$('field-'+name).value=localInput(new Date().toISOString())}
function homeView(){
  const stats=CRM.summary(db),open=db.sales.filter(s=>['Pending','Draft','Confirmed','Out for delivery'].includes(s.status)),outstanding=db.sales.filter(s=>!['Cancelled','Returned'].includes(s.status)).reduce((n,s)=>n+s.total-s.paid,0);
  const inspection=db.batches.filter(b=>b.status!=='Approved'),bulk=db.batches.filter(b=>b.status==='Approved').reduce((n,b)=>n+b.remaining,0),stock=db.products.reduce((n,p)=>n+p.stock*p.litres,0);
  return header('Today','Keep orders moving and customers coming back.',btn('+ Log enquiry','logEnquiry()')+btn('+ New order','sale()',true))+
    `<div class="cards">${card('Follow-ups due',stats.dueFollowUps)}${card('Open orders',open.length)}${card('Outstanding',money(outstanding))}${card('Available honey',(bulk+stock).toLocaleString()+' L')}</div>`+
    panel('Your next actions',CRM.queue(db).filter(f=>f.dueDate<=today()).slice(0,6).map(f=>followUpRow(f)).join('')+inspection.slice(0,4).map(b=>row(esc(b.id),esc(b.status)+' · '+esc(b.supplier),btn('Quality review',`traceBatch('${b.id}')`))).join(''),'All caught up. New follow-ups and quality reviews will appear here.')+
    panel('Orders to move forward',open.slice(-6).reverse().map(s=>orderRow(s)).join(''),'Your next order starts with New order.')+
    panel('Customer opportunities',db.customers.filter(due).slice(0,6).map(c=>row(esc(c.name),'Expected refill '+prediction(c),crmContactActions(c))).join(''),'No refills are currently due.')+
    panel('Feedback to address',db.feedback.filter(f=>f.status==='Open').slice(0,4).map(f=>feedbackRow(f)).join(''),'No open feedback.');
}
function orderRow(s){
  const actions=btn('Invoice',`receipt('${s.id}','Invoice')`)+btn('Payments',`paymentHistory('${s.id}')`)+
    (['Draft','Pending'].includes(s.status)?btn('Confirm',`quickCommand('sale.confirm',{id:'${s.id}'})`,true):'')+
    (['Confirmed','Out for delivery','Delivered'].includes(s.status)?btn(s.status==='Confirmed'?'Dispatch':'Delivery details',`deliveryForm('${s.id}')`):'')+
    (s.paid<s.total&&!['Cancelled','Returned'].includes(s.status)?btn('Record payment',`payment('${s.id}')`):'')+
    (['Draft','Pending','Confirmed'].includes(s.status)?btn('Cancel',`cancelOrder('${s.id}')`):'')+
    (['Delivered','Out for delivery'].includes(s.status)?btn('Return / failed delivery',`returnOrder('${s.id}')`):'');
  return row(customerName(s.customer),`${esc(s.id)} · ${esc(s.status)}<br>${esc(s.name)} · ${money(s.total)} · ${money(s.total-s.paid)} balance`, `<div class="actions">${actions}</div>`);
}
function salesView(){
  let html=header('Orders & payments','Confirm stock, track delivery and keep each payment on record.',btn('+ New order','sale()',true))+tabs(['Orders','Deliveries','Invoices','Receipts','Expenses']);
  if(tab==='Deliveries')return html+deliveryPanel();
  if(tab==='Expenses')return html+panel('Expenses',btn('+ Expense','expenseForm()',true)+db.expenses.slice().reverse().map(e=>row(esc(e.name),esc(e.date),money(e.amount))).join(''));
  if(tab==='Receipts')return html+panel('Payment receipts',db.payments.filter(p=>p.kind==='Payment').slice().reverse().map(p=>row(esc(p.reference),`${esc(p.date)} · ${customerName(db.sales.find(s=>s.id===p.sale)?.customer)} · ${money(p.amount)}`,btn('Receipt PDF',`receipt('${p.sale}','Receipt','${p.id}')`))).join(''),'Record a payment to create a receipt.');
  html+=crmFilter(['All','Draft','Confirmed','Out for delivery','Delivered','Cancelled','Returned']);
  return html+panel(tab==='Invoices'?'Order invoices':'Orders',db.sales.filter(s=>filter==='All'||s.status===filter).slice().reverse().map(orderRow).join(''),'No orders in this view.');
}
function inventoryView(){
  const bulk=db.batches.filter(b=>b.status==='Approved').reduce((n,b)=>n+b.remaining,0),reserved=db.sales.filter(s=>s.status==='Confirmed').reduce((n,s)=>n+s.qty,0),quarantine=db.moves.filter(l=>l.status==='Quarantined').reduce((n,l)=>n+l.remaining,0);
  let html=header('Stock & quality','Receive, inspect and release honey before it can leave.',btn('+ Receive honey','receive()',true)+btn('Package honey','pack()'))+tabs(['Stock','Batches','Packaging history']);
  if(tab==='Batches')return html+panel('Batch control',db.batches.slice().reverse().map(b=>row(esc(b.id)+' · '+esc(b.supplier),`${b.remaining} L bulk remaining · ${esc(b.status)}`,`<div class="actions">${btn('Inspect',`inspect('${b.id}')`)}${btn('History & trace',`traceBatch('${b.id}')`)}${b.status==='Approved'?btn('Place on hold',`holdBatch('${b.id}')`):''}</div>`)).join(''));
  if(tab==='Packaging history')return html+panel('Packaging lots',db.moves.slice().reverse().map(l=>row(esc(l.batch)+' · '+esc(db.products[l.product]?.name),`${l.qty} packed · ${l.remaining} unallocated · ${esc(l.status)} · ${esc(l.date)}`,l.status==='Quarantined'?btn('Inspect & release',`releaseReturn('${l.id}')`):'')).join(''));
  return html+`<div class="cards">${card('Approved bulk',bulk+' L')}${card('Reserved containers',reserved)}${card('Returned in quarantine',quarantine)}${card('Batches on hold',db.batches.filter(b=>b.status!=='Approved').length)}</div>`+panel('Available to sell',db.products.map((p,i)=>row(esc(p.name),money(p.price),p.stock+' containers')).join(''));
}
function moreView(){
  let html=header('Workspace','Your device, suppliers and business preferences.')+tabs(['Device & sync','Messaging','Suppliers','Settings','Activity']);
  if((tab==='Device & sync'||!tab)&&typeof devicePanel==='function')return html+devicePanel();
  if(tab==='Suppliers')return html+panel('Suppliers',btn('+ Supplier','supplierForm()',true)+db.suppliers.map(s=>row(esc(s.name),esc(s.phone)+' · '+esc(s.location))).join(''));
  if(tab==='Settings')return html+panel('Retail pricing',db.products.map((p,i)=>row(esc(p.name),money(p.price),btn('Edit',`editProduct(${i})`))).join(''))+panel('Customer follow-up preferences',row('Refill lead time',db.settings.lead+' days')+row('Usual check-in interval',db.settings.interval+' days')+btn('Edit preferences','preferencesForm()'))+panel('Backup',btn('Download business backup','backup()')+'<p class="muted">Backups contain customer records. Keep them in a private location.</p>');
  if(tab==='Activity')return html+panel('Recent activity',(db.audit||[]).map(a=>row(esc(a.action),esc(a.actor)+' · '+dateTime(a.date),esc(a.entity||''))).join(''),'Workspace changes will appear here.');
  return html+panel('Reach your customers',`<div class="actions">${btn('Individual message','chooseMessage()',true)}${btn('Campaign draft','campaign()')}</div><p class="muted">Messages open in your own app. Drafts are not sent automatically.</p>`)+panel('Campaign drafts',db.campaigns.map(c=>row(esc(c.name),esc(c.channel)+' · '+esc(c.date),btn('Preview',`preview('${c.id}')`))).join(''));
}
function render(){
  if(typeof deviceLocked!=='undefined'&&deviceLocked)return;
  const nav=['Home','Customers','Sales','Inventory','Reports','More'];$('nav').innerHTML=nav.map(p=>`<button class="${page===p?'active':''}" onclick="go('${p}')">${p==='Home'?'Today':p==='Sales'?'Orders':p==='Inventory'?'Stock & quality':p}</button>`).join('');
  $('main').innerHTML=(typeof deviceBar==='function'?deviceBar():'')+(page==='Home'?homeView():page==='Customers'?customerWorkspace():page==='Sales'?salesView():page==='Inventory'?inventoryView():page==='Reports'||page==='More'&&tab==='Reports'?header('Reports','Clear operational figures and downloadable records.')+reportsView():moreView());
}
