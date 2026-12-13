require('dotenv').config({path:'.env.local',quiet:true});
require('dotenv').config({quiet:true});
const {spawnSync}=require('node:child_process');
const env={...process.env};
env.DATABASE_URL=env.DATABASE_URL||'postgresql://build:build@localhost:5432/build';
env.DIRECT_URL=env.DIRECT_URL||env.DATABASE_URL_UNPOOLED||env.POSTGRES_URL_NON_POOLING||env.DATABASE_URL;
const result=spawnSync(process.execPath,[require.resolve('prisma/build/index.js'),...process.argv.slice(2)],{stdio:'inherit',env});
if(result.error)console.error(result.error.message);
process.exit(result.status??1);
