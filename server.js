require('dotenv').config({path:'.env.local',quiet:true});
require('dotenv').config({quiet:true});
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {z}=require('zod');
const Business=require('./public/business'),CRM=require('./public/crm');
const {salePdf,reportPdf}=require('./lib/pdf');
const {createPrismaRepository,createFileRepository,publicState}=require('./lib/repository');
const {createAuth}=require('./lib/auth');
const {execute}=require('./lib/commands');
const {AppError,requireThat}=require('./lib/errors');
function download(res,bytes,type,filename){res.setHeader('Content-Type',type);res.setHeader('Content-Disposition',`attachment; filename="${filename.replace(/[^a-zA-Z0-9_.-]/g,'_')}"`);res.end(bytes);}
function json(res,data,status=200){res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(data));}
async function body(req){if(req.body&&typeof req.body==='object'&&!Buffer.isBuffer(req.body))return req.body;let value=typeof req.body==='string'?req.body:'';if(!value){for await(const chunk of req){value+=chunk;if(Buffer.byteLength(value)>1048576)throw new AppError('This request is too large.',413);}}try{return JSON.parse(value||'{}');}catch{throw new AppError('Invalid JSON.',400);}}
const commandSchema=z.object({action:z.string().min(1).max(80),requestId:z.string().min(12).max(100),version:z.number().int().nonnegative(),payload:z.record(z.string(),z.unknown())});
function createHandler(options={}){
  let repository=options.repository;
  if(!repository){
    if(process.env.DATABASE_URL&&!options.dataFile)repository=createPrismaRepository();
    else if(!process.env.VERCEL||options.dataFile){const file=options.dataFile||path.join(__dirname,'data/business.json');fs.mkdirSync(path.dirname(file),{recursive:true});repository=createFileRepository(file);}
  }
  const auth=createAuth(repository||{},options.auth??Boolean(process.env.VERCEL||repository?.kind==='prisma'));
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');res.setHeader('X-Frame-Options','DENY');
    try{
      const url=new URL(req.url,'http://localhost'),pathname=url.pathname;
      if(pathname==='/api/health')return json(res,{ok:Boolean(repository),database:repository?.kind||'not configured'});
      if(pathname.startsWith('/api/auth/')){
        requireThat(repository,'Connect the Neon database to enable this workspace.',503);
        requireThat((pathname==='/api/auth/me'&&req.method==='GET')||(pathname!=='/api/auth/me'&&req.method==='POST'),'Method not allowed.',405);
        return json(res,await auth.handle(req,res,pathname,req.method==='POST'?await body(req):{}));
      }
      if(pathname.startsWith('/api/')){
        requireThat(repository,'The Neon database has not been configured.',503);
        const user=await auth.session(req);requireThat(user,'Sign in to continue.',401);
        if(req.method==='POST'){
          if(auth.enabled)auth.sameOrigin(req);
          requireThat(user.role==='OWNER'||user.role==='OPERATOR','Your account is read-only.',403);
        }
        if(pathname==='/api/data'){
          if(req.method==='GET')return json(res,publicState(await repository.read()));
          throw new AppError('Direct database replacement is disabled. Use a workspace operation.',405);
        }
        if(pathname==='/api/commands'&&req.method==='POST'){
          const parsed=commandSchema.safeParse(await body(req));requireThat(parsed.success,'Invalid operation request.');
          return json(res,await repository.command(parsed.data,user,execute));
        }
        if(req.method==='GET'){
          const db=publicState(await repository.read());
          const exportMatch=pathname.match(/^\/api\/crm\/(customers|enquiries|followups|feedback)\.csv$/);
          if(exportMatch)return download(res,Business.csv(CRM.exportRows(db,exportMatch[1])),'text/csv; charset=utf-8',`Focus-Honey-${exportMatch[1]}.csv`);
          const docMatch=pathname.match(/^\/api\/documents\/([^/]+)\/(invoice|receipt)\.pdf$/);
          if(docMatch){
            const sale=db.sales.find(s=>s.id===decodeURIComponent(docMatch[1]));requireThat(sale,'Order not found.',404);
            const type=docMatch[2]==='invoice'?'Invoice':'Receipt';
            const receipt=type==='Receipt'?db.payments.filter(p=>p.sale===sale.id&&p.kind==='Payment'&&(!url.searchParams.get('payment')||p.id===url.searchParams.get('payment'))).at(-1):null;
            requireThat(type!=='Receipt'||receipt,'No payment receipt is available for this order.');
            return download(res,await salePdf(db,sale,type,receipt),'application/pdf',`${type}-${receipt?.reference||sale.id}.pdf`);
          }
          const reportMatch=pathname.match(/^\/api\/reports\/(summary\.pdf|sales\.csv|deliveries\.csv|expenses\.csv|analysis\.csv|payments\.csv|stock\.csv)$/);
          if(reportMatch){
            const from=url.searchParams.get('from')||'',to=url.searchParams.get('to')||'';Business.dateRange(from,to);
            if(reportMatch[1]==='summary.pdf')return download(res,await reportPdf(db,from,to),'application/pdf','Focus-Honey-report.pdf');
            const kind=reportMatch[1].split('.')[0];return download(res,Business.csv(Business.exportRows(db,kind,from,to)),'text/csv; charset=utf-8',`Focus-Honey-${kind}.csv`);
          }
        }
        throw new AppError('Not found.',404);
      }
      if(req.method==='GET'){
        const fixed={'/':'index.html','/login':'login.html','/login.html':'login.html','/login.js':'login.js','/app.js':'app.js','/business.js':'business.js','/crm.js':'crm.js','/customers.js':'customers.js','/location-share.js':'location-share.js','/operations.js':'operations.js','/reports.js':'reports.js'};
        const brand=pathname.match(/^\/assets\/brand\/(logo\.png|wordmark\.png|brand\.css|inter-(?:400|600)\.ttf|playfair-display-(?:400|600)\.ttf)$/);
        const icons=pathname.match(/^\/assets\/icons\/(icon-192\.png|icon-512\.png|apple-touch-icon\.png)$/);
        const pwa={'/index.html':'index.html','/sw.js':'sw.js','/pwa.js':'pwa.js','/offline-store.js':'offline-store.js','/offline-core.js':'offline-core.js','/manifest.webmanifest':'manifest.webmanifest','/update.html':'update.html','/update.js':'update.js'};
        const generated=pathname.match(/^\/generated\/(errors|state|commands)\.js$/);
        if(generated){res.setHeader('Content-Type','text/javascript; charset=utf-8');return res.end(fs.readFileSync(path.join(__dirname,'lib',generated[1]+'.js')));}
        const name=fixed[pathname]||pwa[pathname]||(brand?'assets/brand/'+brand[1]:icons?'assets/icons/'+icons[1]:null);
        if(name){if(name==='sw.js')res.setHeader('Service-Worker-Allowed','/');res.setHeader('Content-Type',name.endsWith('.png')?'image/png':name.endsWith('.ttf')?'font/ttf':name.endsWith('.css')?'text/css; charset=utf-8':name.endsWith('.js')?'text/javascript; charset=utf-8':name.endsWith('.webmanifest')?'application/manifest+json; charset=utf-8':'text/html; charset=utf-8');return res.end(fs.readFileSync(path.join(__dirname,'public',name)));}
      }
      throw new AppError('Not found.',404);
    }catch(error){
      const status=error.status||500;
      if(status>=500)console.error('Workspace request failed:',error.code||error.name);
      json(res,{error:status>=500?'The workspace could not complete this request. Please try again.':error.message},status);
    }
  };
}
function createServer(options){return http.createServer(createHandler(options));}
let sharedHandler;const handler=(req,res)=>{if(!sharedHandler)sharedHandler=createHandler();return sharedHandler(req,res);};
if(require.main===module)createServer().listen(process.env.PORT||3000,'127.0.0.1',()=>console.log('Focus Honey: http://localhost:'+(process.env.PORT||3000)));
module.exports={createHandler,createServer,handler};
