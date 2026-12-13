require('dotenv').config({path:'.env.local',quiet:true});
require('dotenv').config({quiet:true});
const {defineConfig}=require('prisma/config');
module.exports=defineConfig({schema:'prisma/schema.prisma',migrations:{path:'prisma/migrations'},datasource:{url:process.env.DIRECT_URL||process.env.DATABASE_URL_UNPOOLED||process.env.DATABASE_URL||'postgresql://build:build@localhost:5432/build'}});
