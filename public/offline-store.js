(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.FocusStore=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
  function createStore({indexedDB=globalThis.indexedDB,locks=globalThis.navigator?.locks,name='focus360-private-v1'}={}){
    if(!indexedDB)throw Error('This browser cannot store offline entries. Use a current browser with device storage enabled.');
    const database=new Promise((resolve,reject)=>{const r=indexedDB.open(name,1);r.onupgradeneeded=()=>{r.result.createObjectStore('workspace');r.result.createObjectStore('leases');};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('Close other Focus360 tabs and try again.'));});
    let leaseToken=null;
    async function transaction(stores,mode,run){const db=await database;return new Promise((resolve,reject)=>{const tx=db.transaction(stores,mode);let result;tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(tx.error||Error('Device storage could not save this change.'));tx.onerror=()=>{};run(tx,value=>{result=value;});});}
    const read=()=>transaction(['workspace'],'readonly',(tx,done)=>{const r=tx.objectStore('workspace').get('current');r.onsuccess=()=>done(r.result||null);});
    const write=value=>transaction(leaseToken?['workspace','leases']:['workspace'],'readwrite',(tx)=>{
      const save=()=>value===null?tx.objectStore('workspace').delete('current'):tx.objectStore('workspace').put(value,'current');
      if(!leaseToken){save();return;}const r=tx.objectStore('leases').get('writer');r.onsuccess=()=>{if(r.result?.token!==leaseToken||r.result.until<Date.now())tx.abort();else save();};
    });
    async function lease(token,release=false){return transaction(['leases'],'readwrite',(tx,done)=>{const store=tx.objectStore('leases'),r=store.get('writer');r.onsuccess=()=>{const old=r.result;if(release){if(old?.token===token)store.delete('writer');done(true);}else if(!old||old.until<Date.now()||old.token===token){store.put({token,until:Date.now()+60000},'writer');done(true);}else done(false);};});}
    async function withLock(run){
      if(locks?.request)return locks.request(name+'-writer',run);
      const token=globalThis.crypto.randomUUID(),deadline=Date.now()+15000;
      while(!await lease(token)){if(Date.now()>deadline)throw Error('Another Focus360 window is saving. Try again shortly.');await new Promise(r=>setTimeout(r,100));}
      leaseToken=token;const renew=setInterval(()=>lease(token).catch(()=>{}),20000);
      try{return await run();}finally{clearInterval(renew);leaseToken=null;await lease(token,true);}
    }
    return {read,write,withLock,async close(){(await database).close();}};
  }
  return {createStore};
});
