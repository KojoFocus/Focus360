(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./crm'));
  else {root.LocationShare=factory(root.CRM);root.LocationShare.capture();}
})(typeof globalThis!=='undefined'?globalThis:this,function(CRM){
  const key='focus360-shared-location',parameters=['locationUrl','locationText','locationTitle'];
  let draft=null,offered=false;
  function parse(params){
    if(!parameters.some(name=>params.has(name)))return null;
    const values=parameters.map(name=>String(params.get(name)||'').slice(0,12000));
    for(const value of values){
      if(!value.trim())continue;
      try{return {map:CRM.locationLink(value),title:values[2].slice(0,200)};}catch{}
    }
    return {map:'',title:values[2].slice(0,200),raw:values.find(Boolean)||'',error:'This share did not include a usable location. Open the place in Maps and share it again.'};
  }
  function capture(){
    const url=new URL(location.href),incoming=parse(url.searchParams);
    if(incoming){
      draft=incoming;
      // Clear shared addresses from the visible URL before loading private data.
      parameters.forEach(name=>url.searchParams.delete(name));
      history.replaceState(null,'',url.pathname+url.search+url.hash);
      try{sessionStorage.setItem(key,JSON.stringify(draft));}catch{}
    }else{
      try{const saved=JSON.parse(sessionStorage.getItem(key)||'null');if(saved&&typeof saved.map==='string'){draft={...saved,map:saved.map?CRM.locationLink(saved.map):''};}}catch{}
    }
  }
  function clear(){draft=null;offered=false;try{sessionStorage.removeItem(key);}catch{}}
  function banner(){return draft?`<div class="device-bar"><div><strong>${draft.map?'Shared location ready':'Location share needs attention'}</strong><span> · Choose where to use it</span></div><div class="actions">${btn('Review location','LocationShare.offer(true)')}${btn('Dismiss','LocationShare.dismiss()')}</div></div>`:'';}
  function dismiss(){clear();render();}
  function updateTargets(){
    const target=$('field-shareTarget').value,select=$('field-shareRecord');
    const records=target==='customer'?db.customers.map(c=>[c.id,c.name+' · '+c.phone]):db.sales.filter(s=>['Draft','Pending','Confirmed','Out for delivery'].includes(s.status)).slice().reverse().map(s=>[s.id,s.id+' · '+(db.customers.find(c=>c.id===s.customer)?.name||'Customer')]);
    select.innerHTML='<option value="">Choose '+(target==='customer'?'a customer':'an order')+'</option>'+records.map(([id,label])=>`<option value="${esc(id)}">${esc(label)}</option>`).join('');
    select.disabled=target==='new';select.hidden=target==='new';select.required=target!=='new';
    $('share-record-label').hidden=target==='new';
    $('share-record-empty').textContent=target!=='new'&&!records.length?'No '+(target==='customer'?'customers':'open orders')+' yet. Start a new order to add one.':'';
  }
  function offer(force=false){
    if(!draft||!force&&(offered||$('modal').open))return;
    offered=true;
    form('Use shared location',`<p>${esc(draft.title||'Choose a customer or order for this location.')}</p>${draft.error?`<p class="form-error">${esc(draft.error)}</p>`:`<a class="button-link" href="${esc(draft.map)}" target="_blank" rel="noopener noreferrer">View location ↗</a>`}`+
      `<details class="optional-fields" ${draft.error?'open':''}><summary>View or correct location</summary>`+field('sharedMap','Location','text',draft.map||draft.raw||'',true)+'</details>'+
      select('shareTarget','Use it for',[['new','A new order'],['order','An open order'],['customer','A customer']])+
      '<label id="share-record-label" for="field-shareRecord">Choose a record</label><select id="field-shareRecord" name="shareRecord"></select><p id="share-record-empty" class="muted"></p>',async values=>{
        const map=CRM.locationLink(values.sharedMap);
        if(values.shareTarget==='new'){
          // Keep the incoming location available if the new order is cancelled.
          $('modal').close();sale('',map);return false;
        }
        const result=await runCommand('location.assign',{target:values.shareTarget,id:values.shareRecord,values:{map}});
        clear();return {...result,target:values.shareTarget};
      },{submitLabel:'Use location',afterSave:result=>result.target==='customer'?profile(recordId(result.id)):orderDetail(result.id)});
    $('field-shareTarget').onchange=updateTargets;updateTargets();
  }
  function help(){
    const iphone=/iPhone|iPad|iPod/i.test(navigator.userAgent);
    const node=$('location-share-help');if(!node)return;
    if(node.innerHTML){node.hidden=!node.hidden;return;}
    node.innerHTML=iphone?'<p>Tap the WhatsApp location to open it in Maps. Use Maps’ Share option to copy the place link, then return here and paste.</p><p class="muted">Direct sharing into the installed web app is supported on Android. This iPhone web app cannot appear in the share sheet.</p>':'<ol><li>Tap the location pin in WhatsApp to open it in Maps.</li><li>In Maps, tap Share and choose Focus Honey (check More if needed).</li><li>Choose the customer or order in Focus Honey.</li></ol><p class="muted">Install Focus Honey from Chrome first. If it is missing from Share, the installed app may still need its updated sharing registration. Copying the Maps link remains available as a fallback.</p>';
    node.hidden=false;
  }
  return {parse,capture,clear,banner,dismiss,offer,updateTargets,help};
});
