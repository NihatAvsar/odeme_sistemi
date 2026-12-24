import test from 'node:test';
import assert from 'node:assert/strict';
import {dayRange,summarizeCollections,compareCounts,revisionOf,type CollectionGroup} from './day-close.js';
const now=new Date('2026-12-24T21:01:42Z');
const g=(provider:string,amount:string,tipAmount:string,count=1,currency='TRY',isTest:boolean|null=false):CollectionGroup=>({provider,currency,isTest,_count:{_all:count},_sum:{amount,tipAmount}});
test('day uses Turkey midnight and exclusive next-day boundary',()=>{
 const {day,start,end}=dayRange(undefined,now);assert.equal(day,'2026-12-25');assert.equal(start.toISOString(),'2026-12-24T21:00:00.000Z');assert.equal(end.toISOString(),'2026-12-25T21:00:00.000Z');
 assert.equal(dayRange('2024-02-29',now).day,'2024-02-29');
});
test('reject future, malformed, and impossible calendar days',()=>{
 for(const d of ['2026-02-29','2026-11-31','2026-13-01','2026-1-1','2026-12-26','2016-05-02',{},'',null,[]])assert.throws(()=>dayRange(d,now),RangeError);
});
test('keep exact kuruş, tips, foreign currency and sandbox/legacy provenance distinct',()=>{
 const r=summarizeCollections([g('register-cash','0.10','0.02'),g('register-cash','0.20','0.01'),g('register-terminal','99.99','0.01'),g('iyzico','50.00','4.99'),g('cash-register','90','0'),g('future','0.01','0'),g('mock-stripe','999','0'),g('iyzico','22','0',1,'TRY',true),g('iyzico','12','0',1,'TRY',null),g('iyzico','4.2','0',2,'USD')]);
 assert.deepEqual(r.buckets[0],{channel:'cash',count:2,principalCents:30,tipCents:3,grossCents:33});
 assert.deepEqual([r.recordedGrossCents,r.recordedPrincipalCents,r.recordedTipCents,r.recordedCount,r.otherCurrencyCount],[24532,24029,503,5,2]);
 assert.equal(r.buckets.find(b=>b.channel==='demo')!.grossCents,102100);assert.equal(r.buckets.find(b=>b.channel==='unverified')!.grossCents,1201);
});
test('unsupported fractional or unsafe totals fail instead of being rounded',()=>{
 assert.equal(summarizeCollections([]).recordedGrossCents,0);
 for(const v of ['1.001','-2.5','Infinity','100000000000000.00'])assert.throws(()=>summarizeCollections([g('iyzico',v,'0')]));
 assert.throws(()=>summarizeCollections([g('iyzico','90071992547409.91','0.01')]));
});
test('unobserved value differs from observed zero, revisions reflect counts and pending records',()=>{
 const r={day:'2026-12-24',...summarizeCollections([g('register-cash','15.35','0.10')]),openAttempts:0,refundedCollectionCount:0};
 assert.deepEqual(compareCounts({cash:1545,terminal:null,online:0},r).map(b=>b.differenceCents),[0,null,0]);
 assert.equal(compareCounts({cash:0,terminal:0,online:null},r)[0].differenceCents,-1545);
 assert.equal(revisionOf(r),revisionOf(structuredClone(r)));assert.notEqual(revisionOf(r),revisionOf({...r,openAttempts:1}));
});
