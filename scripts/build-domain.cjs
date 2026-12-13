const fs=require('node:fs'),path=require('node:path');
fs.mkdirSync(path.join(__dirname,'../public/generated'),{recursive:true});
for(const name of ['errors','state','commands'])fs.copyFileSync(path.join(__dirname,'../lib/'+name+'.js'),path.join(__dirname,'../public/generated/'+name+'.js'));
const crypto=require('node:crypto'),root=path.join(__dirname,'../public');
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.name==='sw.js'?[]:entry.isDirectory()?files(path.join(dir,entry.name)):[path.join(dir,entry.name)]);}
const template=fs.readFileSync(path.join(__dirname,'../lib/service-worker.js'),'utf8');
const hash=crypto.createHash('sha256').update(template);for(const file of files(root).sort())hash.update(path.relative(root,file)).update(fs.readFileSync(file));
fs.writeFileSync(path.join(root,'sw.js'),template.replace('__SHELL_REVISION__',hash.digest('hex').slice(0,20)));
console.log('Shared offline validation generated.');
