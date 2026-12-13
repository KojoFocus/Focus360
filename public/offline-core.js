(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory(require('../lib/state'),require('../lib/commands'));else root.FocusOffline=factory(root.FocusState,root.FocusCommands);})(typeof globalThis!=='undefined'?globalThis:this,function(S,Commands){
  const MAX_OFFLINE_AGE=7*86400000;
  const copy=value=>structuredClone(value);
  function replaceIds(value,mapping){if(typeof value==='string')return mapping[value]||value;if(Array.isArray(value))return value.map(v=>replaceIds(v,mapping));if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,replaceIds(v,mapping)]));return value;}
  function sameUser(a,b){return Boolean(a?.id&&a.id===b?.id&&a.email===b.email);}
  async function applyLocal(db,entry,user){
    const next=copy(db),result=await Commands.execute(next,entry.action,copy(entry.payload),user),mapping={};
    for(const [key,ids] of Object.entries(result.created))ids.forEach((id,i)=>{mapping[id]='local-'+entry.requestId+'-'+key+'-'+i;});
    const data=replaceIds(next,mapping),localResult=replaceIds(result,mapping);S.reconcile(data);S.validate(data);
    data._version=(db._version||0)+1;return {data,result:localResult};
  }
  async function project(state){
    let data=copy(state.base),issue=null;
    for(const entry of state.queue){try{data=(await applyLocal(data,entry,state.user)).data;}catch(error){issue={id:entry.requestId,error:error.message};break;}}
    return {data,issue};
  }
  async function fetchJson(url,options={},network=globalThis.fetch,timeoutMs=15000){
    const controller=new AbortController();let timer;
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Connection timed out.'));},timeoutMs);});
    try{return await Promise.race([(async()=>{const response=await network(url,{...options,credentials:'same-origin',cache:'no-store',signal:controller.signal});return {ok:response.ok,status:response.status,body:await response.json()};})(),deadline]);}finally{clearTimeout(timer);}
  }
  function createEngine({store,fetch:network=globalThis.fetch,changed=()=>{},now=()=>Date.now(),timeoutMs=15000}={}){
    const persist=async state=>{await store.write(state);changed();};
    const request=(url,options)=>fetchJson(url,options,network,timeoutMs);
    function requireState(state){if(!state?.base||!state.user)throw Error('Sign in online once to prepare this device for offline use.');if(state.authRequired||now()-state.verifiedAt>MAX_OFFLINE_AGE)throw Error('Connect and sign in again to unlock this device. Your pending entries are retained.');}
    async function view(){const state=await store.read();if(!state)return null;requireState(state);return {...await project(state),state};}
    async function connect(user,data){return store.withLock(async()=>{let state=await store.read();if(state&&!sameUser(state.user,user)&&state.queue.length)throw Error('Pending entries belong to a different account. Sign back into that account to sync them first.');if(!state||!sameUser(state.user,user))state={schema:1,user:copy(user),base:copy(data),queue:[],lastSync:now()};else {state.user=copy(user);if(!state.queue.length){state.base=copy(data);state.lastSync=now();}}state.verifiedAt=now();state.authRequired=false;await persist(state);return state;});}
    async function enqueue(action,payload){return store.withLock(async()=>{
      const state=await store.read();requireState(state);
      if(!['OWNER','OPERATOR'].includes(state.user.role))throw Error('Your account is read-only.');
      if(state.queue.some(e=>e.status!=='pending'))throw Error('Review the waiting sync issue before adding more changes.');
      const projected=await project(state);if(projected.issue)throw Error('Resolve the waiting entry first: '+projected.issue.error);
      const entry={requestId:globalThis.crypto.randomUUID(),action,payload:replaceIds(copy(payload),state.aliases||{}),version:projected.data._version||0,createdAt:new Date(now()).toISOString(),status:'pending',attempted:false};
      const applied=await applyLocal(projected.data,entry,state.user);entry.localResult=applied.result;state.queue.push(entry);await persist(state);return {result:entry.localResult,data:applied.data};
    });}
    // Only short local mutations hold the writer lock. Network work has its own
    // non-blocking sync lock so a slow radio never makes a form wait to save.
    async function syncWork(){
      const initial=await store.read();if(!initial)return {status:'empty'};
      let me;try{me=await request('/api/auth/me');}catch{return {status:'offline'};}
      if(!me.ok)return {status:'unavailable'};
      const auth=me.body;
      const authenticated=await store.withLock(async()=>{
        const state=await store.read();if(!state||!sameUser(state.user,initial.user))return false;
        if(!sameUser(state.user,auth.user)){state.authRequired=true;await persist(state);return false;}
        state.user=copy(auth.user);state.verifiedAt=now();state.authRequired=false;await persist(state);return true;
      });
      if(!authenticated)return {status:'auth'};
      while(true){
        const prepared=await store.withLock(async()=>{
          const state=await store.read();if(!state||!sameUser(state.user,auth.user))return {status:'auth'};
          const entry=state.queue[0];if(!entry)return {status:'empty'};
          if(entry.status!=='pending')return {status:entry.status};
          entry.attempted=true;await persist(state);return {entry:copy(entry)};
        });
        if(!prepared.entry){if(prepared.status==='empty')break;return prepared;}
        const entry=prepared.entry;let response;
        try{response=await request('/api/commands',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:entry.action,payload:entry.payload,version:entry.version,requestId:entry.requestId})});}
        catch{return {status:'offline'};}
        const result=response.body;let latest=null;
        if(!response.ok&&response.status!==401&&response.status<500&&response.status!==429){try{const r=await request('/api/data');if(r.ok)latest=r.body;}catch{}}
        const committed=await store.withLock(async()=>{
          const state=await store.read();if(!state||!sameUser(state.user,auth.user))return {status:'auth'};
          const head=state.queue[0];if(head?.requestId!==entry.requestId)return {status:'changed'};
          if(response.status===401){state.authRequired=true;head.attempted=false;await persist(state);return {status:'auth'};}
          if(!response.ok){
            if(response.status>=500||response.status===429)return {status:'unavailable'};
            head.attempted=false;head.status=response.status===409?'conflict':'rejected';head.error=result.error||'This entry needs review.';
            if(latest&&latest._version>=state.base._version)state.base=latest;
            await persist(state);return {status:head.status};
          }
          const mapping={};
          for(const [key,ids] of Object.entries(head.localResult.created||{}))ids.forEach((id,i)=>{if(result.result.created?.[key]?.[i])mapping[id]=result.result.created[key][i];});
          for(const key of ['id','customerId'])if(head.localResult[key]&&result.result[key])mapping[head.localResult[key]]=result.result[key];
          state.aliases={...state.aliases,...mapping};state.queue.shift();
          state.queue=state.queue.map(e=>({...e,payload:replaceIds(e.payload,mapping),localResult:replaceIds(e.localResult,mapping)}));
          state.base=result.data;state.lastSync=now();await persist(state);return {status:'accepted'};
        });
        if(!['accepted','changed'].includes(committed.status))return committed;
      }
      const before=await store.read();let latest;try{latest=await request('/api/data');}catch{return {status:'offline'};}
      return store.withLock(async()=>{
        const state=await store.read();if(!state||!sameUser(state.user,auth.user))return {status:'auth'};
        if(latest.status===401){state.authRequired=true;await persist(state);return {status:'auth'};}
        if(!latest.ok)return {status:'unavailable'};
        // Someone can save on this device while the read is in flight. Keep
        // their queue and its base rather than replacing it with an older read.
        if(state.queue.length||state.base._version!==before?.base._version)return {status:'pending'};
        if(latest.body._version>=state.base._version)state.base=latest.body;
        state.lastSync=now();await persist(state);return {status:'synced'};
      });
    }
    async function sync(){return store.withSyncLock?store.withSyncLock(syncWork):syncWork();}
    async function review(requestId){return store.withLock(async()=>{const state=await store.read();requireState(state);const entry=state.queue[0];if(!entry||entry.requestId!==requestId||entry.status==='pending')throw Error('Refresh the sync list before reviewing.');entry.version=state.base._version;entry.status='pending';entry.error='';await persist(state);});}
    async function discard(requestId){return store.withLock(async()=>{const state=await store.read();requireState(state);const at=state.queue.findIndex(e=>e.requestId===requestId);if(at<0)throw Error('Entry not found.');if(state.queue.slice(at).some(e=>e.attempted))throw Error('Reconnect and sync first to check whether this entry already reached the server.');state.queue.splice(at);await persist(state);});}
    async function clear(){return store.withLock(async()=>{const state=await store.read();if(state?.queue.length)throw Error('Sync or resolve pending entries before signing out.');await store.write(null);changed();});}
    return {view,connect,enqueue,sync,review,discard,clear,raw:()=>store.read()};
  }
  return {createEngine,applyLocal,project,replaceIds,fetchJson,MAX_OFFLINE_AGE};
});
