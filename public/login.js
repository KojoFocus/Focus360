const element=id=>document.getElementById(id);
const setupToken=new URLSearchParams(location.hash.slice(1)).get('setup');
if(setupToken){history.replaceState(null,'','/login');element('title').textContent='Set up your workspace';element('intro').textContent='Create your owner password to start using Focus Honey. This setup link works once.';element('name-field').classList.remove('hidden');element('email-field').classList.add('hidden');element('email').required=false;element('password').minLength=12;element('password').autocomplete='new-password';element('password-label').textContent='Create password · at least 12 characters';element('submit').textContent='Create owner account';}
fetch('/api/auth/me').then(r=>r.json()).then(data=>{if(data.user)location.replace('/');else if(setupToken&&!data.setupAvailable){element('error').textContent='This setup link is no longer available. Sign in with your owner account.';element('submit').disabled=true;}}).catch(()=>{element('error').textContent='Could not connect to the workspace. Please refresh.';});
element('login-form').onsubmit=async event=>{
  event.preventDefault();element('submit').disabled=true;element('error').textContent='';
  try{const response=await fetch(setupToken?'/api/auth/setup':'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(setupToken?{token:setupToken,name:element('name').value,password:element('password').value}:{email:element('email').value,password:element('password').value})});const body=await response.json();if(!response.ok)throw Error(body.error||'Sign-in failed.');location.replace('/');}
  catch(error){element('error').textContent=error.message;element('submit').disabled=false;}
};
