const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const CRM=require('../public/crm'),Share=require('../public/location-share');

test('shared places are found in Android text, URL or title fields',()=>{
  for(const name of ['locationText','locationUrl','locationTitle']){
    const draft=Share.parse(new URLSearchParams({[name]:'Delivery pin\nhttps://maps.app.goo.gl/place'}));
    assert.equal(draft.map,'https://maps.app.goo.gl/place');
  }
  assert.equal(Share.parse(new URLSearchParams('other=value')),null);
  assert.match(Share.parse(new URLSearchParams({locationText:'Hello'})).error,/usable location/);
  for(const value of ['javascript:alert(1)','data:text/html,test','https://user:password@example.test'])assert.equal(Share.parse(new URLSearchParams({locationText:value})).map,'');
});

test('coordinates and Android geo links become usable map destinations',()=>{
  for(const input of ['5.6037, -0.1870','geo:5.6037,-0.187','geo:0,0?q=5.6037%2C-0.187%28Delivery%29']){
    const url=new URL(CRM.locationLink(input));assert.equal(url.searchParams.get('query'),'5.6037,-0.187');
  }
  assert.equal(new URL(CRM.locationLink('geo:0,0?q=Spintex%20Accra')).searchParams.get('query'),'Spintex Accra');
  for(const input of ['91,0','0,-181','geo:100,0'])assert.throws(()=>CRM.locationLink(input),/valid range/);
});

function browser(storage=new Map(),search=''){
  const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{value:id==='field-shareTarget'?'new':'',open:false,hidden:false,close(){this.open=false;}});return nodes.get(id);};
  const calls=[],context=vm.createContext({CRM,URL,URLSearchParams,location:{href:'https://focus.example/'+search},history:{replaceState:(_state,_title,url)=>calls.push(['replace',url])},sessionStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},$:node,btn:label=>label,esc:value=>String(value||''),field:()=>'',select:()=>'',db:{customers:[{id:'c1',name:'Ama',phone:'0200000000'}],sales:[{id:'s1',customer:'c1',status:'Draft'}]},form:(_title,_body,submit,options)=>{context.submit=submit;context.options=options;},runCommand:async(action,payload)=>{calls.push(['command',action,payload]);return {id:payload.id};},sale:(...args)=>calls.push(['sale',...args]),render:()=>{},profile:()=>{},orderDetail:()=>{},recordId:id=>id});
  vm.runInContext(fs.readFileSync('public/location-share.js','utf8'),context);
  return {context,calls,node,storage};
}

test('share intake clears URL parameters, survives sign-in navigation and waits for an explicit destination',async()=>{
  const first=browser(new Map(),'?locationText=https%3A%2F%2Fmaps.app.goo.gl%2Fplace&keep=1');
  assert.deepEqual(first.calls,[['replace','/?keep=1']]);assert.equal(first.storage.size,1);
  const next=browser(first.storage);assert.match(next.context.LocationShare.banner(),/Shared location ready/);
  next.context.LocationShare.offer();assert.equal(next.calls.length,0,'Receiving a share must not alter business records');
  await next.context.submit({sharedMap:'https://maps.app.goo.gl/place',shareTarget:'order',shareRecord:'s1'});
  assert.equal(next.calls[0][1],'location.assign');assert.equal(next.calls[0][2].target,'order');assert.equal(next.calls[0][2].id,'s1');assert.equal(next.storage.size,0);assert.equal(next.context.LocationShare.banner(),'');
});

test('starting a new order keeps the incoming location available until the order is saved',async()=>{
  const h=browser(new Map(),'?locationText=geo%3A5.6%2C-0.2');h.context.LocationShare.offer();
  const result=await h.context.submit({sharedMap:'geo:5.6,-0.2',shareTarget:'new'});
  assert.equal(result,false);assert.equal(h.calls.at(-1)[0],'sale');assert.equal(h.calls.at(-1)[2],CRM.locationLink('geo:5.6,-0.2'));assert.equal(h.storage.size,1);
  h.context.LocationShare.dismiss();assert.equal(h.storage.size,0);
});

test('shared location is preserved when a customer with a different saved map is chosen',()=>{
  const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{value:''});return nodes.get(id);};
  const context=vm.createContext({$:node,db:{customers:[{id:'c1',location:'Accra',map:'https://maps.app.goo.gl/old'}]}});
  vm.runInContext(fs.readFileSync('public/operations.js','utf8'),context);
  node('field-customer').value='c1';vm.runInContext("orderSharedMap='https://maps.app.goo.gl/incoming';chooseOrderCustomer()",context);
  assert.equal(node('field-map').value,'https://maps.app.goo.gl/incoming');assert.equal(node('field-location').value,'Accra');
});

test('manifest registers location shares at the cached app entry point',()=>{
  const manifest=JSON.parse(fs.readFileSync('public/manifest.webmanifest','utf8'));
  assert.equal(manifest.share_target.action,'/');assert.equal(manifest.share_target.method,'GET');
  assert.deepEqual(manifest.share_target.params,{title:'locationTitle',text:'locationText',url:'locationUrl'});
});
