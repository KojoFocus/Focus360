require('dotenv').config({path:'.env.local',quiet:true});
const fs=require('node:fs');
const {createPrismaRepository}=require('../lib/repository');
(async()=>{if(!process.env.DATABASE_URL)throw Error('Set the Neon DATABASE_URL first.');const source=process.argv[2]||'data/business.json';if(!fs.existsSync(source))throw Error('Legacy data file not found.');const repository=createPrismaRepository();try{console.log('Private migration complete:',await repository.import(JSON.parse(fs.readFileSync(source,'utf8'))));}finally{await repository.prisma.$disconnect();}})().catch(error=>{console.error('Migration failed:',error.code||error.message);process.exitCode=1;});
