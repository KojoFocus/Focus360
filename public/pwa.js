let offlineEngine=null,deviceState=null,deviceIssue=null,deviceNetwork='connecting',deviceSyncing=false,deviceRefreshTimer=null,deviceInstallPrompt=null,deviceRegistration=null,deviceListeners=false,deviceSyncPromise=null,deviceLocked=false;
const operationNames={'customer.save':'Save customer profile','enquiry.create':'Log enquiry','customer.stage':'Update relationship','interaction.create':'Log conversation','followup.create':'Schedule follow-up','followup.complete':'Complete follow-up','followup.cancel':'Cancel follow-up','feedback.create':'Record feedback','feedback.resolve':'Resolve feedback','supplier.create':'Add supplier','product.update':'Update product','expense.create':'Record expense','settings.update':'Update preferences','campaign.create':'Create campaign draft','sale.create':'Create order','sale.confirm':'Confirm order','sale.cancel':'Cancel order','sale.return':'Record return','payment.record':'Record payment','payment.refund':'Record refund','delivery.update':'Update delivery','batch.receive':'Receive honey','batch.inspect':'Inspect batch','batch.hold':'Hold batch','stock.package':'Package honey','stock.releaseReturn':'Release returned stock'};
const deviceChannel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('focus360-device'):null;
Object.assign(operationNames,{'sale.delete':'Delete mistaken order','batch.delete':'Delete mistaken batch','sale.confirm':'Prepare order','location.assign':'Attach shared location'});
function deviceChanged(){deviceChannel?.postMessage({type:'changed'});clearTimeout(deviceRefreshTimer);deviceRefreshTimer=setTimeout(()=>refreshDevice().catch(()=>{}),100);}
function initialiseDevice(){if(!offlineEngine)offlineEngine=FocusOffline.createEngine({store:FocusStore.createStore(),changed:deviceChanged});return offlineEngine;}
async function deviceFetch(url,options={}){return FocusOffline.fetchJson(url,options);}
function deviceBar(){
  const count=deviceState?.queue.length||0,problem=deviceState?.queue.some(e=>e.status!=='pending')||deviceIssue;
  const label=deviceSyncing?'Syncing…':problem?'Sync needs review':deviceNetwork==='offline'?'Offline':deviceNetwork==='unavailable'?'Connection unavailable':count?'Waiting to sync':'Up to date';
  return `<div id="device-bar" class="device-bar ${problem?'needs-review':''}"><div><strong>${label}</strong><span>${count?' · '+count+' pending '+(count===1?'entry':'entries'):deviceState?.lastSync?' · Saved '+dateTime(new Date(deviceState.lastSync).toISOString()):' · Preparing this device'}</span>${count||deviceNetwork==='offline'?'<small>Changes are provisional until synced. Check current stock and quality holds before dispatch.</small>':''}</div><div class="actions">${btn('Sync & device',"go('More','Device & sync')")}${!matchMedia('(display-mode: standalone)').matches?btn('Install app','installApp()'):''}</div></div>`;
}
async function refreshDevice(){
  if(!offlineEngine)return;const view=await offlineEngine.view();if(!view)return;
  deviceLocked=false;deviceState=view.state;deviceIssue=view.issue;db=CRM.initialize(view.data);currentUser=view.state.user;
  if(typeof selectedCustomerId!=='undefined')selectedCustomerId=deviceState.aliases?.[selectedCustomerId]||selectedCustomerId;
  if(typeof selectedCustomerId!=='undefined'&&selectedCustomerId&&!db.customers.some(c=>c.id===selectedCustomerId)){selectedCustomerId='';if(page==='Customers')tab='All customers';}
  render();const footer=document.querySelector('aside .foot');if(footer)footer.innerHTML=`${esc(currentUser.name)}<br>${btn('Sign out','signOut()')}`;
  if(typeof LocationShare!=='undefined')LocationShare.offer();
}
function lockedDevice(message){deviceLocked=true;$('main').innerHTML=header('Connect to sign in',esc(message))+panel('Your entries stay on this device','<p>Connect to the internet and sign in with the same account to continue.</p><a href="/login">Sign in</a>');}
async function startWorkspace(){
  try{initialiseDevice();}catch(error){$('main').innerHTML=header('Device storage unavailable',esc(error.message),btn('Try again','bootstrap()'));return;}
  setupDeviceListeners();registerDeviceWorker();
  let verifiedUser=null;
  try{
    const me=await deviceFetch('/api/auth/me');if(!me.ok)throw Error('Could not connect to the workspace.');const auth=me.body;
    if(!auth.user){await offlineEngine.sync();location.replace('/login');return;}verifiedUser=auth.user;
    const response=await deviceFetch('/api/data');if(!response.ok)throw Error('Could not load the latest records.');
    await offlineEngine.connect(auth.user,response.body);deviceNetwork='online';await refreshDevice();
    if(deviceState.queue.length)await syncDevice();
  }catch(error){
    try{const saved=await offlineEngine.raw();
      if(verifiedUser&&saved&&(saved.user.id!==verifiedUser.id||saved.user.email!==verifiedUser.email))throw Error('Pending entries belong to a different account. Sign back into that account first.');
      if(verifiedUser&&saved)await offlineEngine.connect(verifiedUser,saved.base);
      const view=await offlineEngine.view();if(!view)throw error;deviceNetwork='offline';await refreshDevice();
    }catch(offlineError){lockedDevice(offlineError.message);}
  }
}
function setupDeviceListeners(){
  if(deviceListeners)return;deviceListeners=true;
  window.addEventListener('online',()=>syncDevice());window.addEventListener('offline',()=>{deviceNetwork='offline';render();});
  window.addEventListener('focus',()=>{if(navigator.onLine)syncDevice();});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&navigator.onLine)syncDevice();});
  setInterval(()=>{if(!document.hidden&&navigator.onLine&&!$('modal').open)syncDevice();},45000);
  deviceChannel?.addEventListener('message',event=>{if(event.data?.type==='auth')lockedDevice('Your session needs to be renewed.');else refreshDevice().catch(error=>lockedDevice(error.message));});
  navigator.serviceWorker?.addEventListener('message',event=>{if(event.data?.type==='sync-complete'){deviceNetwork=event.data.status==='offline'?'offline':'online';if(event.data.status==='auth')lockedDevice('Please sign in again.');else refreshDevice().catch(error=>lockedDevice(error.message));if(event.data.status==='pending')syncDevice();}});
  navigator.serviceWorker?.addEventListener('controllerchange',()=>render());
  window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();deviceInstallPrompt=event;render();});
  window.addEventListener('appinstalled',()=>{deviceInstallPrompt=null;render();});
}
async function registerDeviceWorker(){
  if(!('serviceWorker'in navigator))return;
  try{deviceRegistration=await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'});deviceRegistration.addEventListener('updatefound',()=>{const worker=deviceRegistration.installing;worker?.addEventListener('statechange',()=>{if(worker.state==='installed')render();});});}
  catch{notice('Phone installation could not be prepared. Keep this page open and try again online.');}
}
async function scheduleDeviceSync(){try{const registration=await navigator.serviceWorker?.ready;if(registration?.sync)await registration.sync.register('focus360-outbox');}catch{} }
async function saveOnDevice(action,payload){
  const saved=await initialiseDevice().enqueue(action,payload);db=CRM.initialize(saved.data);await refreshDevice();
  navigator.storage?.persist?.().catch(()=>{});scheduleDeviceSync();if(navigator.onLine)syncDevice();return saved.result;
}
async function syncDevice(){
  if(deviceSyncPromise)return deviceSyncPromise;if(!offlineEngine)return;
  deviceSyncPromise=(async()=>{deviceSyncing=true;render();try{
    const result=await offlineEngine.sync();deviceNetwork=['offline','unavailable'].includes(result.status)?result.status:'online';
    if(result.status==='pending')setTimeout(()=>syncDevice(),0);
    if(result.status==='auth'){deviceChannel?.postMessage({type:'auth'});lockedDevice('Your session expired. Pending entries are retained.');return;}
    await refreshDevice();
  }catch(error){deviceNetwork='unavailable';if(/sign in|unlock/i.test(error.message))lockedDevice(error.message);else notice(error.message);}finally{deviceSyncing=false;deviceSyncPromise=null;if(deviceState&&!deviceLocked)render();}})();return deviceSyncPromise;
}
function installApp(){
  if($('modal').open)$('modal').close();
  $('modal').innerHTML=`<h2>Focus Honey on your phone</h2><p>Open this app online and sign in once. Your last synced workspace and new entries will then be available offline on this device.</p>${deviceInstallPrompt?btn('Install Focus Honey','confirmDeviceInstall()',true):'<p><strong>Android:</strong> open this page in Chrome, then use the browser menu → Install app or Add to Home screen.</p><p><strong>iPhone:</strong> open this page in Safari, tap Share → Add to Home Screen → Add.</p>'}<p class="muted">When internet returns, open the app to sync. Some browsers can also sync while the app is closed. This device stores private customer records; use your own phone and keep it locked.</p>${btn('Close','modal.close()')}`;$('modal').showModal();
}
async function confirmDeviceInstall(){if(!deviceInstallPrompt)return;const prompt=deviceInstallPrompt;deviceInstallPrompt=null;await prompt.prompt();await prompt.userChoice;$('modal').close();render();}
function entryDetails(payload){
  const labels={id:'Related record',customer:'Customer',supplierId:'Supplier',product:'Product',qty:'Quantity',paid:'Initial payment',amount:'Amount',date:'Date',leftAt:'Departure',arrivedAt:'Arrival',dueDate:'Follow-up date',followUpDate:'Next follow-up',doNotContact:'Do not contact',orderId:'Related order',riderName:'Rider name',riderContact:'Rider contact'};
  const values={...payload,...payload.values};delete values.values;
  return '<dl class="entry-details">'+Object.entries(values).filter(([,v])=>v!==undefined&&v!=='').map(([key,value])=>{
    if(key==='items')value=value.map(i=>(db.products[i.product]?.name||'Product')+' × '+i.qty+' @ '+money(i.price)).join('; ');
    else if(key==='customer')value=db.customers.find(c=>c.id===value)?.name||value;
    else if(key==='supplierId')value=db.suppliers.find(s=>s.id===value)?.name||value;
    else if(key==='product')value=db.products[Number(value)]?.name||value;
    else if(value&&typeof value==='object')value=Object.values(value).join(', ');
    return `<dt>${esc(labels[key]||key.replace(/([A-Z])/g,' $1').replace(/^./,c=>c.toUpperCase()))}</dt><dd>${esc(value)}</dd>`;
  }).join('')+'</dl>';
}
function devicePanel(){
  const queue=deviceState?.queue||[],offline=deviceNetwork==='offline';
  return panel('Install & offline access',`<p>Use Focus Honey from your home screen. This device keeps a private copy after you sign in online.</p><div class="actions">${btn('Install app','installApp()',true)}${btn('Sync now','syncDevice()')}${deviceRegistration?.waiting?btn('Update app','updateDeviceApp()'):''}</div><p class="muted">${navigator.serviceWorker?.controller?'Offline app files are ready.':'Keep the app open online while offline files are prepared.'}</p><p class="muted">${offline?'Using the last saved copy.':'Last sync: '+(deviceState?.lastSync?dateTime(new Date(deviceState.lastSync).toISOString()):'Not yet synced')}. Sign in online at least once every seven days. PDF and CSV downloads need internet and a completed sync.</p><p class="muted">Stock reservations, payments and delivery updates recorded offline are provisional until the server accepts them. Another device may have changed stock or placed a batch on hold.</p>`)+
    panel('Waiting to sync',queue.map((entry,i)=>row(esc(operationNames[entry.action]||'Workspace entry'),`${dateTime(entry.createdAt)} · ${entry.status==='pending'?'Pending':entry.status==='conflict'?'Review required':'Not accepted'}${entry.error?'<div class="form-error">'+esc(entry.error)+'</div>':''}`,`<div class="actions">${btn(i===0&&entry.status!=='pending'?'Review':'View',`reviewDeviceEntry('${entry.requestId}')`)}</div>`)).join(''),'All entries are synced.')+
    (queue.length?panel('Keep a recovery copy',`<p>Download the pending entries before clearing browser storage or changing phones. They are not in the cloud yet.</p>${btn('Download pending entries','exportDeviceQueue()')}`):'')+
    panel('This device',`<p>Signing out removes the saved workspace from this device after pending entries are synced or resolved.</p>${btn('Sign out','signOut()')}`);
}
async function reviewDeviceEntry(id){
  const state=await offlineEngine.raw(),index=state.queue.findIndex(e=>e.requestId===id),entry=state.queue[index];if(!entry){await refreshDevice();return;}
  const recordId=entry.payload.id||entry.payload.values?.customer||entry.payload.values?.batch;
  const latest=FocusState.keys.flatMap(key=>state.base[key]).find(r=>r.id===recordId);
  const products=state.base.products.map(p=>row(esc(p.name),'Latest synced stock',p.stock+' available')).join('');
  if($('modal').open)$('modal').close();$('modal').innerHTML=`<h2>${esc(operationNames[entry.action]||'Pending entry')}</h2><p>${dateTime(entry.createdAt)}</p>${entry.error?'<p class="form-error">'+esc(entry.error)+'</p>':''}<h3>Your entry</h3>${entryDetails(entry.payload)}${index===0&&entry.status!=='pending'?`<h3>Latest synced information</h3>${latest?entryDetails(Object.fromEntries(Object.entries(latest).filter(([key])=>['name','phone','location','status','total','paid','remaining','date','notes','doNotContact'].includes(key)))):''}${products}<p>Applying this entry uses the latest records. Stock, payment and quality rules will be checked again. Following entries may need separate review.</p>${btn('Apply to latest records',`applyDeviceEntry('${id}')`,true)}`:''}<div class="actions crm-spaced">${!entry.attempted?btn('Discard this and following entries',`confirmDiscardDevice('${id}')`):'<p class="muted">Reconnect and sync to check whether this entry reached the server before discarding it.</p>'}${btn('Close','modal.close()')}</div>`;$('modal').showModal();
}
async function applyDeviceEntry(id){if(!navigator.onLine){notice('Connect before applying a reviewed entry.');return;}try{await offlineEngine.review(id);$('modal').close();await syncDevice();}catch(error){notice(error.message);}}
async function confirmDiscardDevice(id){const state=await offlineEngine.raw(),index=state.queue.findIndex(e=>e.requestId===id);if(index<0)return;$('modal').close();$('modal').innerHTML=`<h2>Discard pending entries?</h2><p>This removes this entry and the ${state.queue.length-index-1} following entries from this device, including anything depending on them. Synced records remain in the cloud.</p><div class="actions">${btn('Download recovery copy','exportDeviceQueue()')}${btn('Discard pending entries',`discardDeviceEntries('${id}')`)}${btn('Keep entries','modal.close()',true)}</div>`;$('modal').showModal();}
async function discardDeviceEntries(id){try{await offlineEngine.discard(id);$('modal').close();await refreshDevice();}catch(error){notice(error.message);}}
function downloadDeviceJson(value,name){const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download=name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
async function exportDeviceQueue(){const state=await offlineEngine.raw();downloadDeviceJson({format:'Focus360 pending recovery v1',exportedAt:new Date().toISOString(),...state},'Focus-Honey-pending-'+today()+'.json');}
async function updateDeviceApp(){if(deviceState?.queue.length){notice('Sync or resolve pending entries before updating the app.');return;}if(!deviceRegistration?.waiting)return;navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});deviceRegistration.waiting.postMessage({type:'activate-update'});}
