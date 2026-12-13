const crypto=require('node:crypto');
const bcrypt=require('bcryptjs');
const {requireThat,AppError}=require('./errors');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const safeEqual=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
function sameOrigin(req){
  const origin=req.headers.origin;
  requireThat(origin,'Open this form in the Focus Honey app.',403);
  let host;try{host=new URL(origin).host;}catch{throw new AppError('Invalid request origin.',403);}
  requireThat(host===req.headers.host||host===req.headers['x-forwarded-host']||origin===process.env.APP_URL,'Request origin is not allowed.',403);
}
function createAuth(repository,enabled){
  const prisma=repository.prisma;
  const actor=user=>({id:user.id,name:user.name,email:user.email,role:user.role});
  async function session(req){
    if(!enabled)return {id:'local-owner',name:'Focus Honey owner',email:'local@focushoney',role:'OWNER'};
    const token=req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith('focus_session='))?.slice(14);
    if(!token||!prisma)return null;
    const record=await prisma.session.findUnique({where:{tokenHash:hash(token)},include:{user:true}});
    return record&&record.expiresAt>Date.now()&&record.user.workspaceId===repository.workspaceId?actor(record.user):null;
  }
  function cookie(req,res,token,maxAge=604800){res.setHeader('Set-Cookie',`focus_session=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${maxAge}${process.env.VERCEL||req.headers['x-forwarded-proto']==='https'?'; Secure':''}`);}
  async function start(req,res,user){const token=crypto.randomBytes(32).toString('base64url');await prisma.session.create({data:{id:crypto.randomUUID(),tokenHash:hash(token),userId:user.id,expiresAt:new Date(Date.now()+604800000)}});cookie(req,res,token);return actor(user);}
  return {enabled,session,sameOrigin,
    async handle(req,res,path,body){
      if(path==='/api/auth/me'){
        if(!enabled)return {user:await session(req),setupAvailable:false};
        await repository.ensure();const count=await prisma.user.count({where:{workspaceId:repository.workspaceId}});
        return {user:await session(req),setupAvailable:count===0&&Boolean(process.env.BOOTSTRAP_TOKEN_HASH),databaseReady:true};
      }
      requireThat(enabled&&prisma,'Cloud authentication requires a configured database.',503);sameOrigin(req);await repository.ensure();
      if(path==='/api/auth/logout'){
        const token=req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith('focus_session='))?.slice(14);
        if(token)await prisma.session.deleteMany({where:{tokenHash:hash(token)}});cookie(req,res,'',0);return {ok:true};
      }
      const key=hash(String(req.headers['x-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0]);
      const attempts=await prisma.loginAttempt.findUnique({where:{id:key}});
      requireThat(!attempts||attempts.resetAt<Date.now()||attempts.failures<8,'Too many attempts. Try again in 15 minutes.',429);
      if(path==='/api/auth/setup'){
        requireThat(await prisma.user.count({where:{workspaceId:repository.workspaceId}})===0,'The owner account has already been set up.',409);
        requireThat(process.env.ADMIN_EMAIL&&process.env.BOOTSTRAP_TOKEN_HASH,'Owner setup has not been configured.',503);
        requireThat(safeEqual(hash(String(body.token||'')),process.env.BOOTSTRAP_TOKEN_HASH),'Invalid or expired setup link.',403);
        requireThat(typeof body.password==='string'&&body.password.length>=12&&body.password.length<=128,'Use a password between 12 and 128 characters.');
        const passwordHash=await bcrypt.hash(body.password,12);
        const user=await prisma.user.create({data:{workspaceId:repository.workspaceId,email:process.env.ADMIN_EMAIL.toLowerCase().trim(),name:String(body.name||'Focus Honey owner').trim().slice(0,100),passwordHash,role:'OWNER'}});
        return {user:await start(req,res,user)};
      }
      requireThat(path==='/api/auth/login','Unknown authentication route.',404);
      const email=String(body.email||'').toLowerCase().trim(),password=String(body.password||'');
      const user=await prisma.user.findUnique({where:{email}});
      const valid=user&&password.length<=128&&await bcrypt.compare(password,user.passwordHash);
      if(!valid){
        const resetAt=new Date(Date.now()+900000);
        await prisma.loginAttempt.upsert({where:{id:key},create:{id:key,failures:1,resetAt},update:!attempts||attempts.resetAt<Date.now()?{failures:1,resetAt}:{failures:{increment:1}}});
        throw new AppError('Email or password is incorrect.',401);
      }
      await prisma.loginAttempt.deleteMany({where:{id:key}});return {user:await start(req,res,user)};
    }
  };
}
module.exports={createAuth,sameOrigin,hash};
