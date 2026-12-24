import { test } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

/** Real API has a 10/minute staff-login limit per address. All synthetic roles in this suite share
 * one loopback address. Space legitimate fixture sign-ins out; never exempt tests or change server limits.
 * Workers are serial. Store timestamps only in Playwright's per-run temporary output (even across worker restart).
 */
export async function paceStaffSignIn(){
  const info=test.info(), file=path.join(info.project.outputDir,'.staff-sign-in-times.json');
  await mkdir(info.project.outputDir, {recursive:true});
  let recent:number[]=[];
  try{
    const data=JSON.parse(await readFile(file,'utf8'));
    if(!Array.isArray(data)||data.some(v=>!Number.isSafeInteger(v)))throw Error('Test oturum zamanı dosyası geçersiz.');
    recent=data.filter(v=>v>Date.now()-61_000);
  }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  if(recent.length>=8){
    const wait=Math.max(0,recent[recent.length-8]+61_000-Date.now());
    if(wait>62_000)throw Error('Test saati beklenmedik biçimde değişti.');
    // Preserve the test's original time budget for the actual customer journey.
    info.setTimeout(info.timeout+wait);
    await delay(wait);
  }
  const now=Date.now();recent=recent.filter(v=>v>now-61_000);recent.push(now);
  await writeFile(file,JSON.stringify(recent),{mode:0o600});
}
