const fs=require('node:fs');
const crypto=require('node:crypto');
const State=require('./state');
const {AppError,requireThat}=require('./errors');
const WORKSPACE='focus-honey';
const clean=value=>JSON.parse(JSON.stringify(value));
const definitions=[
  ['suppliers','supplier',r=>({name:r.name})],
  ['customers','customer',r=>({name:r.name,phoneKey:require('../public/crm').normalizePhone(r.phone)||'missing-'+r.id})],
  ['products','product',(r,i)=>({position:i,name:r.name,priceCents:State.cents(r.price),stock:r.stock})],
  ['batches','batch',r=>({supplierId:r.supplierId||null,status:r.status,quantityMl:State.ml(r.qty),remainingMl:State.ml(r.remaining)})],
  ['moves','packagingLot',(r,i,db)=>({batchId:r.batch,productId:db.products[r.product].id,quantity:r.qty,remaining:r.remaining,status:r.status})],
  ['sales','sale',r=>({customerId:r.customer,status:r.status,totalCents:State.cents(r.total),date:r.date})],
  ['payments','payment',r=>({saleId:r.sale,reference:r.reference,amountCents:State.cents(r.amount),kind:r.kind,date:r.date})],
  ['inspections','inspection',r=>({batchId:r.batch,decision:r.status,inspector:r.inspector})],
  ['expenses','expense',r=>({amountCents:State.cents(r.amount),date:r.date})],
  ['campaigns','campaign',()=>({})],
  ['interactions','interaction',r=>({customerId:r.customer,date:r.date})],
  ['followUps','followUp',r=>({customerId:r.customer,status:r.status,dueDate:r.dueDate})],
  ['feedback','feedback',r=>({customerId:r.customer,saleId:r.orderId||null,status:r.status,rating:r.rating})],
  ['stockMovements','stockMovement',()=>({})]
];
function hashCommand(action,payload){return crypto.createHash('sha256').update(JSON.stringify({action,payload})).digest('hex');}
async function writeRecords(tx,before,after){
  const removedSales=(before.sales||[]).filter(r=>!after.sales.some(s=>s.id===r.id)).map(r=>r.id);
  if(removedSales.length){
    await tx.allocation.deleteMany({where:{saleId:{in:removedSales}}});
    await tx.saleItem.deleteMany({where:{saleId:{in:removedSales}}});
  }
  // Remove children before parents, inside the same workspace transaction.
  for(const [key,model] of [...definitions].reverse()){
    const ids=(before[key]||[]).filter(r=>!after[key].some(s=>s.id===r.id)).map(r=>r.id);
    if(ids.length)await tx[model].deleteMany({where:{workspaceId:WORKSPACE,id:{in:ids}}});
  }
  for(const [key,model,columns] of definitions){
    for(const [i,row] of after[key].entries()){
      const old=before[key]?.find(r=>r.id===row.id);if(JSON.stringify(old)===JSON.stringify(row))continue;
      const data={workspaceId:WORKSPACE,...columns(row,i,after),data:clean(row)};
      await tx[model].upsert({where:{id:row.id},create:{id:row.id,...data},update:data});
      if(key==='sales'){
        for(const [n,item] of row.items.entries()){
          const id=row.id+':item:'+n,itemData={saleId:row.id,productId:after.products[item.product].id,quantity:item.qty,unitPriceCents:State.cents(item.price)};
          await tx.saleItem.upsert({where:{id},create:{id,...itemData},update:itemData});
        }
        for(const [n,a] of row.allocations.entries()){
          const id=row.id+':allocation:'+n,allocation={saleId:row.id,lotId:a.lot,quantity:a.qty};
          await tx.allocation.upsert({where:{id},create:{id,...allocation},update:allocation});
        }
      }
    }
  }
}
function createPrismaRepository(){
  const {PrismaClient}=require('@prisma/client');
  const {PrismaPg}=require('@prisma/adapter-pg');
  const connection=new URL(process.env.DATABASE_URL);connection.searchParams.set('sslmode','verify-full');
  const prisma=globalThis.__focusPrisma||(globalThis.__focusPrisma=new PrismaClient({adapter:new PrismaPg({connectionString:connection.toString(),max:5,connectionTimeoutMillis:15000})}));
  let ensured;
  async function ensure(){
    if(!ensured)ensured=prisma.$transaction(async tx=>{
      const workspace=await tx.workspace.upsert({where:{id:WORKSPACE},create:{id:WORKSPACE,name:'Focus Honey',settings:State.empty().settings},update:{}});
      if(await tx.product.count({where:{workspaceId:WORKSPACE}})===0)await writeRecords(tx,Object.fromEntries(State.keys.map(k=>[k,[]])),State.empty());
      return workspace;
    },{timeout:20000,maxWait:10000}).catch(error=>{ensured=null;throw error;});
    return ensured;
  }
  async function read(tx){
    const workspace=await tx.workspace.findUniqueOrThrow({where:{id:WORKSPACE}});
    const db={settings:workspace.settings,_version:workspace.version};
    for(const [key,model] of definitions){const rows=await tx[model].findMany({where:{workspaceId:WORKSPACE},...(key==='products'?{orderBy:{position:'asc'}}:{orderBy:{id:'asc'}})});db[key]=rows.map(r=>r.data);if(key!=='products')db[key].sort((a,b)=>String(a.createdAt||a.date||a.id).localeCompare(String(b.createdAt||b.date||b.id))||a.id.localeCompare(b.id));}
    db.audit=(await tx.auditEntry.findMany({where:{workspaceId:WORKSPACE},orderBy:{createdAt:'desc'},take:50})).map(r=>({id:r.id,actor:r.actor,action:r.action,entity:r.entity,date:r.createdAt.toISOString(),details:r.details}));
    return db;
  }
  return {kind:'prisma',prisma,workspaceId:WORKSPACE,ensure,
    async read(){await ensure();return prisma.$transaction(tx=>read(tx),{isolationLevel:'RepeatableRead',timeout:20000});},
    async command(input,actor,execute){
      await ensure();const digest=hashCommand(input.action,input.payload);
      try{return await prisma.$transaction(async tx=>{
        const prior=await tx.commandReceipt.findUnique({where:{id:input.requestId}});
        if(prior){requireThat(prior.workspaceId===WORKSPACE&&prior.payloadHash===digest,'This request identifier was already used.',409);return {result:prior.result,data:await read(tx),replayed:true};}
        const changed=await tx.workspace.updateMany({where:{id:WORKSPACE,version:input.version},data:{version:{increment:1}}});
        requireThat(changed.count===1,'Records changed in another session. Reload and review before trying again.',409);
        const before=await read(tx),after=structuredClone(before);
        const result=await execute(after,input.action,input.payload,actor);
        State.reconcile(after);State.validate(after);after._version=input.version+1;
        await writeRecords(tx,before,after);
        await tx.workspace.update({where:{id:WORKSPACE},data:{settings:clean(after.settings)}});
        await tx.auditEntry.create({data:{id:State.uid('audit'),workspaceId:WORKSPACE,actor:actor.email||actor.name,action:input.action,entity:result?.id||null,details:clean(result||{})}});
        await tx.commandReceipt.create({data:{id:input.requestId,workspaceId:WORKSPACE,payloadHash:digest,result:clean(result||{})}});
        return {result,data:await read(tx)};
      },{isolationLevel:'Serializable',timeout:30000,maxWait:10000});}
      catch(error){
        if(error.status===409||['P2034','P2002'].includes(error.code)){
          const prior=await prisma.commandReceipt.findUnique({where:{id:input.requestId}});
          if(prior&&prior.workspaceId===WORKSPACE&&prior.payloadHash===digest)return {result:prior.result,data:await prisma.$transaction(tx=>read(tx),{isolationLevel:'RepeatableRead'}),replayed:true};
          if(error.status===409)throw error;
          throw new AppError('Another request updated these records. Reload before trying again.',409);
        }
        throw error;
      }
    },
    async import(data){await ensure();return prisma.$transaction(async tx=>{
      requireThat(await tx.customer.count({where:{workspaceId:WORKSPACE}})===0&&await tx.sale.count({where:{workspaceId:WORKSPACE}})===0,'Import is only allowed into an empty workspace.',409);
      const db=State.normalize(data);State.validate(db);const before=await read(tx);
      // Preserve seeded product IDs so existing foreign keys remain stable.
      db.products.forEach((p,i)=>{if(before.products[i])p.id=before.products[i].id;});
      await writeRecords(tx,before,db);await tx.workspace.update({where:{id:WORKSPACE},data:{settings:db.settings,version:{increment:1}}});
      await tx.auditEntry.create({data:{id:State.uid('audit'),workspaceId:WORKSPACE,actor:'Migration',action:'legacy.import',details:{customers:db.customers.length,orders:db.sales.length}}});
      return {customers:db.customers.length,orders:db.sales.length};
    },{timeout:30000});}
  };
}
function createFileRepository(file){
  let queue=Promise.resolve();
  const read=()=>{const db=fs.existsSync(file)?State.normalize(JSON.parse(fs.readFileSync(file,'utf8'))):State.empty();db._version=db._version||0;return db;};
  return {kind:'file',read:async()=>read(),async command(input,actor,execute){
    const task=queue.then(async()=>{
      const before=read(),digest=hashCommand(input.action,input.payload),prior=before._commands?.[input.requestId];
      if(prior){requireThat(prior.hash===digest,'Request identifier already used.',409);return {result:prior.result,data:publicState(before),replayed:true};}
      requireThat(before._version===input.version,'Records changed in another session. Reload before trying again.',409);
      const after=structuredClone(before),result=await execute(after,input.action,input.payload,actor);
      State.reconcile(after);State.validate(after);after._version++;after._commands={...after._commands,[input.requestId]:{hash:digest,result}};
      after.audit=[{id:State.uid('audit'),actor:actor.email||actor.name,action:input.action,entity:result?.id,date:new Date().toISOString(),details:result},...(after.audit||[])].slice(0,500);
      fs.writeFileSync(file+'.tmp',JSON.stringify(after,null,2));fs.renameSync(file+'.tmp',file);
      return {result,data:publicState(after)};
    });queue=task.catch(()=>{});return task;
  }};
}
function publicState(db){const value=structuredClone(db);delete value._commands;return value;}
module.exports={createPrismaRepository,createFileRepository,publicState,writeRecords,WORKSPACE};
