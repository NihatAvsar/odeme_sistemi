/** Cold integration suite. No external PSP, destructive reset or live account. */
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {requireEmptyTestDb} from './throwaway-db.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),server=join(root,'server');
async function main(){
 const dsn=await requireEmptyTestDb(process.env.INTEGRATION_DATABASE_URL,/^\/odeme_team_test$/);
 const env={...process.env,DATABASE_URL:dsn,NODE_ENV:'test',PAYMENT_PROVIDER:'mock-stripe',CORS_ORIGIN:'http://localhost:5173',
  IYZICO_API_KEY:'',IYZICO_SECRET_KEY:'',AUTH_INTEGRATION:'1',RUN_ORDER_WORKFLOW_DB_TESTS:'1',RUN_PAYMENT_REVIEW_DB_TESTS:'1',RUN_PAYMENT_DB_TESTS:'1'};
 const run=(cwd,args)=>{const r=spawnSync(process.execPath,args,{cwd,env,stdio:'inherit',shell:false});if(r.error)throw r.error;if(r.status!==0)throw new Error('Entegrasyon kontrolü başarısız.');};
 run(root,['node_modules/prisma/build/index.js','migrate','deploy']);
 run(root,['node_modules/prisma/build/index.js','generate']);
 run(server,['--import','tsx','--test','--test-concurrency=1','src/auth/access.integration.test.ts','test/staff-management.integration.ts','src/services/order-approval.db.test.ts','test/settlement.integration.ts','test/payment-review.integration.ts','test/management-reports.integration.ts']);
}
main().catch(e=>{console.error(e instanceof Error?e.message:'Entegrasyon başarısız.');process.exitCode=1;});
