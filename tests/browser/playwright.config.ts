import {defineConfig} from '@playwright/test';
import {resolve} from 'node:path';
const root=resolve(import.meta.dirname,'../..');
const api=process.env.E2E_API,site=process.env.E2E_SITE;
if (!api?.startsWith('http://127.0.0.1:')||!site?.startsWith('http://127.0.0.1:')||!process.env.E2E_PASSWORD)
 throw new Error('npm run verify:browser komutunu ayrı ve boş bir yerel test veritabanı ile kullanın.');
export default defineConfig({
 testDir:'.',testMatch:'*.spec.ts',workers:1,fullyParallel:false,retries:0,
 timeout:60_000,expect:{timeout:9_000},reporter:'list',outputDir:resolve(root,'test-results'),
 use:{baseURL:site,locale:'tr-TR',timezoneId:'Europe/Istanbul',browserName:'chromium',headless:true,
   launchOptions:{executablePath:process.env.E2E_CHROMIUM||undefined,args:['--disable-dev-shm-usage']}},
 webServer:[
  {command:'node --import tsx src/index.ts',cwd:resolve(root,'server'),url:api+'/health',reuseExistingServer:false,timeout:30_000,stdout:'ignore',stderr:'pipe'},
  {command:'node node_modules/vite/bin/vite.js --config vite.config.ts --strictPort --host 127.0.0.1 --port '+new URL(site).port,cwd:root,url:site,reuseExistingServer:false,timeout:40_000,stdout:'ignore',stderr:'pipe'},
 ],
});
