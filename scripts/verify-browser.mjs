/** Reproducible local-only browser workflow. Never migrates a populated database. */
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {requireEmptyTestDb} from './throwaway-db.mjs';
import {createServer} from 'node:net';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const args=process.argv.slice(2);
const run=(argv,cwd,env)=>{
 const r=spawnSync(process.execPath,argv,{cwd,env,stdio:'inherit',shell:false});
 if(r.error)throw r.error;if(r.status!==0)throw new Error('Doğrulama adımı başarısız: '+(r.signal??r.status));
};
async function port(){const s=createServer();await new Promise((resolve,reject)=>s.once('error',reject).listen(0,'127.0.0.1',resolve));const p=s.address().port;await new Promise(r=>s.close(r));return p;}
async function main(){
 const dsn=await requireEmptyTestDb(process.env.E2E_DATABASE_URL,/^\/odeme_(e2e|team)_test(?:_[a-zA-Z0-9_]+)?$/);
 const apiPort=await port();let sitePort=await port();while(sitePort===apiPort)sitePort=await port();
 const api='http://127.0.0.1:'+apiPort, site='http://127.0.0.1:'+sitePort, password=randomBytes(20).toString('base64url');
 const env={...process.env,DATABASE_URL:dsn,NODE_ENV:'test',PAYMENT_PROVIDER:'mock-stripe',IYZICO_API_KEY:'',IYZICO_SECRET_KEY:'',STAFF_PASSWORD:password,
  PORT:String(apiPort),CORS_ORIGIN:site,VITE_API_BASE_URL:api,VITE_SOCKET_URL:api,E2E_API:api,E2E_SITE:site,E2E_PASSWORD:password,LOG_LEVEL:'warn'};
 run(['node_modules/prisma/build/index.js','migrate','deploy'],root,env);
 run(['node_modules/prisma/build/index.js','generate'],root,env);
 run(['--import','tsx','src/seed.ts'],path.join(root,'server'),env);
 run(['--import','tsx','src/cli/staff.ts','create','demo-restaurant','test-sahip','OWNER','Test Yöneticisi'],path.join(root,'server'),env);
 run(['--import','tsx','src/cli/staff.ts','create','demo-restaurant','test-kasa','CASHIER','Test Kasiyeri'],path.join(root,'server'),env);
 run(['--import','tsx','src/cli/staff.ts','create','demo-restaurant','test-mutfak','KITCHEN','Test Mutfağı'],path.join(root,'server'),env);
 run(['node_modules/@playwright/test/cli.js','test','--config','tests/browser/playwright.config.ts',...args],root,env);
}
main().catch(e=>{console.error(e instanceof Error?e.message:'Doğrulama başarısız.');process.exitCode=1;});
