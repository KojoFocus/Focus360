// Run locally once. Tokens never enter command arguments, Git, or build output.
const fs=require('node:fs'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const file='tmp/owner-setup.json';fs.mkdirSync('tmp',{recursive:true});
const setup=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{token:crypto.randomBytes(32).toString('base64url')};
setup.hash=crypto.createHash('sha256').update(setup.token).digest('hex');fs.writeFileSync(file,JSON.stringify(setup));
const email=process.argv[2];if(!email||!email.includes('@'))throw Error('Pass the owner email address.');
const cli=process.env.VERCEL_CLI_PATH;if(!cli)throw Error('Set VERCEL_CLI_PATH to the installed Vercel CLI entry point.');
for(const environment of ['production'])for(const [key,value] of [['ADMIN_EMAIL',email.toLowerCase()],['BOOTSTRAP_TOKEN_HASH',setup.hash]]){
  const result=spawnSync(process.execPath,[cli,'env','add',key,environment,'--scope','kojofocus-projects','--force','--yes'],{input:value+'\n',encoding:'utf8',stdio:['pipe','pipe','pipe']});
  if(result.status!==0)throw Error('Could not configure '+key+' for '+environment+': '+result.stderr);
  console.log('Configured '+key+' for '+environment+'.');
}
let env=fs.readFileSync('.env.local','utf8');env=env.replace(/^ADMIN_EMAIL=.*\r?\n?/gm,'').replace(/^BOOTSTRAP_TOKEN_HASH=.*\r?\n?/gm,'');fs.writeFileSync('.env.local',env+'\nADMIN_EMAIL='+email.toLowerCase()+'\nBOOTSTRAP_TOKEN_HASH='+setup.hash+'\n');
console.log('Owner setup configured. One-time token retained only in ignored local setup file.');
