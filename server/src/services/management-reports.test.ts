import assert from 'node:assert/strict';
import test from 'node:test';
import {reportRange} from './management-reports.js';
const now=new Date('2026-12-21T21:03:00.000Z');
test('report days are Türkiye days at midnight and the end is exclusive',()=>{
 const r=reportRange({},now); assert.equal(r.from.toISOString(),'2026-12-21T21:00:00.000Z');assert.equal(r.end.toISOString(),'2026-12-22T21:00:00.000Z');
 const a=reportRange({fromDay:'2026-12-20',toDay:'2026-12-22'},now);assert.equal(+a.end-+a.from,3*86400000);
 const legacy=reportRange({from:'2026-12-19T21:00:00Z',to:'2026-12-22T20:59:59.999Z'},now);assert.deepEqual(legacy,a);
});
test('mixed, incomplete, invalid, future and overly broad ranges fail without reading the ledger',()=>{
 for(const q of [{from:null},{toDay:'2026-12-20'},{fromDay:[],toDay:'2026-12-20'},{from:'2026-01-01',to:'2026-01-02'},{fromDay:'2026-02-30',toDay:'2026-03-02'},{from:'2026-12-20T10:00:00Z',to:'2026-12-20T10:00:01Z',toDay:'2026-12-22'},{fromDay:'2026-12-01',toDay:'2026-11-11'},{fromDay:'2026-11-01',toDay:'2026-12-23'},{fromDay:'2026-01-01',toDay:'2026-12-22'}])assert.throws(()=>reportRange(q,now),{code:'INVALID_REPORT_RANGE'});
});
