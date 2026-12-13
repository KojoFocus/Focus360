document.getElementById('update').onclick=async()=>{
  const button=document.getElementById('update'),status=document.getElementById('status');button.disabled=true;status.textContent='Downloading the latest app files… Keep this page open.';
  let timer;
  try{
    if(!('serviceWorker'in navigator))throw Error('Open this page in a current Chrome or Safari browser.');
    await Promise.race([(async()=>{
      const registration=await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'});await registration.update();
      if(registration.installing)await new Promise((resolve,reject)=>{const worker=registration.installing;const check=()=>{if(worker.state==='installed'||worker.state==='activated')resolve();else if(worker.state==='redundant')reject(Error('The update could not be downloaded. Try again with a connection.'));};worker.addEventListener('statechange',check);check();});
      if(registration.waiting)await new Promise(resolve=>{navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true});registration.waiting.postMessage({type:'activate-update'});});
      status.textContent='Update ready. Opening your workspace…';location.replace('/');
    })(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('The download is taking longer than expected. Check your connection and try again. Your saved entries have not been cleared.')),60000);})]);
  }catch(error){status.textContent=error.message;button.disabled=false;}finally{clearTimeout(timer);}
};
