import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {reportRange,reportOverview,reportSummary,dailyRevenue,productSales,tablePerformance,paymentMethods} from '../src/services/management-reports.js';
const dbUrl = new URL(process.env.DATABASE_URL ?? 'invalid:');
if(process.env.RUN_PAYMENT_DB_TESTS!=='1'||process.env.NODE_ENV==='production'||dbUrl.protocol!=='mysql:'||!['127.0.0.1','localhost','[::1]'].includes(dbUrl.hostname)||!/^\/odeme_(team_)?test(?:_[a-zA-Z0-9_]+)?$/.test(dbUrl.pathname))
  throw new Error('Use an explicit disposable loopback database and RUN_PAYMENT_DB_TESTS=1.');
const {prisma}=await import('../src/lib/prisma.js');
const cleanup:string[]=[];
test.after(async()=>{try{for(const id of cleanup)await prisma.restaurant.delete({where:{id}});}finally{await prisma.$disconnect();}});
async function site(){
 const r=await prisma.restaurant.create({data:{name:'Test mutfağı',slug:'report-'+randomUUID()}});cleanup.push(r.id);
 const t=await prisma.table.create({data:{restaurantId:r.id,code:'1',name:'Örnek masa',qrToken:randomUUID()}});
 const s=await prisma.tableSession.create({data:{restaurantId:r.id,tableId:t.id}});
 return {r,t,s};
}
const a=new Date('2024-03-01T20:59:59.999Z'), b=new Date('2024-03-01T21:00:00.000Z');
const range=(fromDay:string,toDay=fromDay)=>reportRange({fromDay,toDay});
type Site=Awaited<ReturnType<typeof site>>;
async function bill(s:Site, name:string,price:string,discount:string,fee:string,at:Date=b){
 const cents=(v:string)=>Math.round(Number(v)*100);const total=((cents(price)-cents(discount)+cents(fee))/100).toFixed(2);
 return prisma.order.create({data:{restaurantId:s.r.id,sessionId:s.s.id,status:'PAID',subtotal:price,total,paidTotal:total,remaining:0,discount,serviceFee:fee,closedAt:at,items:{create:{nameSnapshot:name,unitPriceSnapshot:price,lineTotal:price,quantity:1,status:'PAID'}}}});
}
type State='SUCCESS'|'PENDING'|'REFUNDED';
async function pay(orderId:string,amount:string,tip:string,provider:string,isTest:boolean|null,at:Date,currency='TRY',status:State='SUCCESS'){
 return prisma.payment.create({data:{orderId,amount,tipAmount:tip,provider,isTest,currency,status,type:'AMOUNT_SPLIT',processedAt:at,idempotencyKey:randomUUID()}});
}
test('management reports count actual partial principal on collection day; final products and discounts are counted once on close',async()=>{
 const s=await site(), outside=await site();
 const r=await bill(s,'Ana yemek','100.00','20.00','5.00');
 await pay(r.id,'40.00','1.01','register-cash',false,a);await pay(r.id,'45.00','0.99','register-terminal',false,b);
 const demo=await bill(s,'Demo ürün','130.00','0','0');await pay(demo.id,'130.00','15','mock-stripe',true,b);
 const mixed=await bill(s,'Karışık kaynak','20.00','0','0');await pay(mixed.id,'12.50','1.20','cash-register',null,b);await pay(mixed.id,'7.50','0','iyzico',null,b);
 const unknown=await bill(s,'Bilinmiyor','9.00','0','0');await pay(unknown.id,'9.00','0','unknown',false,b);
 const fx=await bill(s,'Euro ürün','11.00','0','0');await pay(fx.id,'11.00','2','register-cash',false,b,'EUR');
 const invalid=await bill(s,'Eksik','200.00','0','0');await pay(invalid.id,'0.23','0','iyzico',false,b);
 const outsideOrder=await bill(outside,'Başka işletme','999.00','0','0');await pay(outsideOrder.id,'999.00','50','register-cash',false,b);
 await pay(demo.id,'2.00','0','register-cash',false,b,'TRY','REFUNDED');await pay(demo.id,'3.00','0','register-cash',false,b,'TRY','PENDING');
 const before=range('2024-03-01'),after=range('2024-03-02'),both=range('2024-03-01','2024-03-02');
 const d1=await reportSummary(prisma,s.r.id,before),d2=await reportSummary(prisma,s.r.id,after),combined=await reportSummary(prisma,s.r.id,both);
 assert.deepEqual([d1.totalRevenue,d1.tipTotal,d1.closedOrderCount,d1.discountTotal],[40,1.01,0,0]);
 assert.deepEqual([d2.totalRevenue,d2.tipTotal,d2.closedOrderCount,d2.discountTotal,d2.serviceFeeTotal],[57.73,2.19,1,20,5]);
 assert.deepEqual([combined.totalRevenue,combined.tipTotal,combined.paymentCount,combined.orderCount,combined.averageCheck],[97.73,3.2,4,3,32.58]);
 assert.deepEqual(await dailyRevenue(prisma,s.r.id,both),[{date:'2024-03-01',totalRevenue:40,tipTotal:1.01,paymentCount:1},{date:'2024-03-02',totalRevenue:57.73,tipTotal:2.19,paymentCount:3}]);
 assert.deepEqual(await productSales(prisma,s.r.id,before),[]);assert.deepEqual(await productSales(prisma,s.r.id,both),[{menuItemId:null,name:'Ana yemek',quantity:1,revenue:100}]);
 assert.deepEqual(await tablePerformance(prisma,s.r.id,both),[{tableId:s.t.id,tableCode:'1',tableName:'Örnek masa',sessionCount:1,paymentCount:4,revenue:97.73,averageCheck:97.73}]);
 const types=await paymentMethods(prisma,s.r.id,after);assert.deepEqual(types.map(m=>[m.provider,m.total]),[['register-terminal',45],['cash-register',12.5],['iyzico',0.23]]);
 assert.equal((await reportSummary(prisma,outside.r.id,both)).totalRevenue,999);
 // A late-closing cashier sees distinct calendar days, even one millisecond apart.
 // Reuse the actual closing ledger queries, not a second implementation of the cutoff.
 const {dayRange,summarizeCollections}=await import('../src/services/day-close.js');
 const {collectionGroups,closingEntries}=await import('../src/services/closing-ledger.js');
 const priorWindow=dayRange('2024-03-01'), currentWindow=dayRange('2024-03-02');
 const prior=summarizeCollections(await collectionGroups(prisma,s.r.id,priorWindow));
 const current=summarizeCollections(await collectionGroups(prisma,s.r.id,currentWindow));
 assert.deepEqual([prior.recordedGrossCents,current.recordedGrossCents],[4101,5992]);
 assert.deepEqual([prior.recordedPrincipalCents,current.recordedPrincipalCents],[4000,5773]);
 assert.equal(prior.recordedGrossCents+current.recordedGrossCents,10093);
 assert.equal(current.buckets.find(v=>v.channel==='demo')!.grossCents,14500);
 assert.equal(current.otherCurrencyCount,1);
 const prevCash=await closingEntries(prisma,s.r.id,{window:priorWindow,channel:'cash',basis:'1:4000:101'});
 const nextPos=await closingEntries(prisma,s.r.id,{window:currentWindow,channel:'terminal',basis:'1:4500:99'});
 assert.deepEqual(prevCash.entries.map(v=>[v.at,v.grossCents]),[[a.toISOString(),4101]]);
 assert.deepEqual(nextPos.entries.map(v=>[v.at,v.grossCents]),[[b.toISOString(),4599]]);
 assert.equal((await closingEntries(prisma,s.r.id,{window:currentWindow,channel:'cash',basis:'0:0:0'})).count,0);

});


test('saved cashier counts are a separate immutable journal; dated pages and exports reflect the original observation', async t => {
  const { once } = await import('node:events');
  const { createApp } = await import('../src/app.js');
  const { hashPassword } = await import('../src/auth/password.js');
  const { savedCheckCsv, describeCoverage } = await import('../../src/features/closing/closing-evidence.js');
  const { randomUUID } = await import('node:crypto');
  const here = await site();
  const elsewhere = await site();
  const day = '2024-03-02';
  const reqKey = randomUUID();
  const weekPath='/api/admin/reports/closing/week?endDay='+day;
  const password = 'test-only-' + randomUUID();
  const hash = await hashPassword(password);
  for (const shop of [here, elsewhere]) {
    for (const role of ['CASHIER','WAITER'] as const) await prisma.staffAccount.create({
      data: { restaurantId: shop.r.id, username:role.toLowerCase(), role, displayName:'=Test sayımı', passwordHash:hash }
    });
  }
  const order = await bill(here,'Günün yemeği','72.50','0','0');
  await pay(order.id,'72.50','2.50','register-cash',false,b);

  const server = createApp().listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(async () => {
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await prisma.dailyClosingCheck.deleteMany({ where: {restaurantId: {in:[here.r.id,elsewhere.r.id]}} });
  });
  const address=server.address(); assert.ok(address && typeof address === 'object');
  const root='http://127.0.0.1:'+address.port;
  const path='/api/admin/reports/closing';
  async function http(path:string,cookie='',body?:unknown,extra:Record<string,string>={}) {
    const res=await fetch(root+path, { method:body===undefined?'GET':'POST',
      headers: { Cookie:cookie, 'Content-Type':'application/json','X-Requested-With':'restaurant-app',...extra },
      ...(body===undefined?{}:{body:JSON.stringify(body)}) });
    return { status:res.status, body:await res.json(), headers:res.headers };
  }
  async function login(slug:string,username:string) {
    const res=await http('/api/staff/login','',{restaurantSlug:slug,username,password});
    assert.equal(res.status,200); const cookie=res.headers.get('set-cookie')?.split(';')[0]; assert.ok(cookie);return cookie;
  }
  const cashier=await login(here.r.slug,'cashier');
  const other=await login(elsewhere.r.slug,'cashier');
  const waiter=await login(here.r.slug,'waiter');
  const view=await http(path+'?day='+day,cashier);
  assert.equal(view.status,200);assert.equal(view.body.nextCheckCursor,null);
  const overview=await http('/api/admin/reports/overview?fromDay='+day+'&toDay='+day,cashier);
  assert.equal(overview.status,200);
  assert.deepEqual([overview.body.summary.totalRevenue,overview.body.summary.tipTotal,overview.body.days[0].totalRevenue,overview.body.days[0].tipTotal],[72.5,2.5,72.5,2.5]);
  assert.deepEqual([overview.body.methods[0].total,overview.body.tables[0].revenue,overview.body.products[0].revenue],[72.5,72.5,72.5]);
  assert.equal((await http('/api/admin/reports/overview?fromDay='+day+'&toDay='+day,waiter)).status,403);
  const otherOverview=await http('/api/admin/reports/overview?fromDay='+day+'&toDay='+day,other);
  assert.equal(otherOverview.body.summary.totalRevenue,0);assert.deepEqual(otherOverview.body.days,[]);
  const entryPath=path+'/entries?'+new URLSearchParams({day,channel:'cash'});
  const basisHeader={'X-Closing-Basis':'1:7250:250'};
  const entries=await http(entryPath,cashier,undefined,basisHeader);
  assert.equal((await http(entryPath,cashier)).status,400);
  assert.equal((await http(entryPath+'&basis=1:7250:250',cashier)).status,400);
  assert.equal(entries.status,200);assert.equal(entries.body.entries[0].grossCents,7500);
  assert.equal((await http(entryPath,waiter)).status,403);assert.equal((await http(entryPath)).status,401);
  assert.match(entries.headers.get('cache-control')??'',/no-store/);
  const emptyWeek=await http(weekPath,cashier);
  assert.equal(emptyWeek.status,200);assert.equal(emptyWeek.body.days.length,7);assert.equal(emptyWeek.body.days[6].day,'2024-02-25');
  assert.ok(emptyWeek.body.days.every((r:{check:unknown})=>r.check===null)); // collected but not counted
  assert.equal((await http(weekPath,waiter)).status,403);assert.equal((await http(weekPath)).status,401);
  assert.equal((await http(weekPath+'&restaurantId='+elsewhere.r.id,cashier)).status,400);
  assert.equal((await http(path+'/week?endDay=2017-01-01',cashier)).body.days.length,1);
  assert.equal((await http(path+'/week?endDay=2024-02-30',cashier)).status,400);
  assert.match(emptyWeek.headers.get('cache-control')??'',/no-store/);
  const input={day, requestKey:reqKey, displayedRevision:view.body.revision,
    counts:{cash:0,terminal:7500,online:null},note:'=Örnek; "sayım"\n2. satır'};
  const save=await http(path+'/checks',cashier,input);
  assert.equal(save.status,201);
  const savedId=save.body.id;
  const checkedWeek=await http(weekPath,cashier);const lastCheck=checkedWeek.body.days[0].check;
  assert.deepEqual(lastCheck.observed,{measured:['cash','terminal'],variances:[{channel:'cash',differenceCents:-7500},{channel:'terminal',differenceCents:7500}]});
  assert.deepEqual(lastCheck.changedChannels,[]);
  assert.deepEqual(Object.keys(lastCheck).sort(),['createdAt','observed','changedChannels'].sort());
  assert.ok(!JSON.stringify(checkedWeek.body).includes('Test sayımı'));
  assert.ok((await http(weekPath,other)).body.days.every((r:{check:unknown})=>r.check===null));

  // A later recorded TRY collection must never change the saved snapshot, its filename or CSV amounts.
  await pay(order.id,'10.00','0.00','register-cash',false,b);
  const later=await http(path+'?day='+day,cashier);
  assert.equal(later.body.recordedGrossCents,8500);
  const afterNewPayment=(await http(weekPath,cashier)).body.days[0].check;
  assert.deepEqual(afterNewPayment.observed,lastCheck.observed);assert.deepEqual(afterNewPayment.changedChannels,['cash']);

  const check=later.body.checks[0];
  assert.equal(check.id,savedId);assert.equal(check.snapshot.recordedGrossCents,7500);
  assert.notEqual(check.snapshot.revision,later.body.revision);
  const csv=savedCheckCsv(check); assert.ok(csv.startsWith('\uFEFF'));assert.ok(csv.includes('TSİ'));
  assert.match(csv,/"Nakit";"TRY";"75,00";"0,00";"-75,00";"Eksik"/);
  assert.match(csv,/"Fiziksel POS";"TRY";"0,00";"75,00";"75,00";"Fazla"/);
  assert.match(csv,/"Çevrim içi";"TRY";"0,00";"";"";"Sayılmadı"/);
  assert.ok(csv.includes('"\'=Test sayımı"'));assert.ok(csv.includes('"\'=Örnek; ""sayım""\n2. satır"'));
  assert.ok(!csv.includes('85,00'));
  assert.deepEqual(describeCoverage(check.observation.differences),{
    measured:2,total:3,unmatched:2,status:'2 kanalda fark var',
  });
  const replay=await http(path+'/checks',cashier,input);
  assert.deepEqual([replay.status,replay.body.id,replay.body.replayed],[200,savedId,true]);
  const stale=await http(path+'/checks',cashier,{...input,requestKey:randomUUID()}); assert.equal(stale.status,409);

  const original=await prisma.dailyClosingCheck.findUniqueOrThrow({where:{id:savedId}});
  const ids:string[]=[];
  for(let i=0;i<13;i++) {
    const id='history_'+randomUUID().replaceAll('-','');ids.push(id);
    await prisma.dailyClosingCheck.create({data:{
      id, restaurantId:here.r.id, businessDay:day, requestKey:randomUUID(), recordedById:original.recordedById,
      recordedByName:'Önceki sayım', observation:check.observation, snapshot:check.snapshot, createdAt:b
    }});
  }
  const first=await http(path+'?day='+day,cashier); assert.equal(first.body.checks.length,10);
  const next=first.body.nextCheckCursor; assert.equal(next,first.body.checks[9].id);
  const q='?'+new URLSearchParams({day,before:next});
  const end=await http(path+'/checks'+q,cashier); assert.equal(end.status,200); assert.equal(end.body.nextCheckCursor,null);
  assert.equal(end.body.checks.length,4);
  const all=[...first.body.checks,...end.body.checks].map((v:{id:string})=>v.id);
  assert.deepEqual(all,[savedId,...ids.sort().reverse()]);
  assert.equal((await http(path+'/checks'+q,other)).status,400);
  assert.equal((await http(path+'/checks?day=2024-03-01&before='+next,cashier)).status,400);
  assert.equal((await http(path+'/checks?day='+day+'&before=not-found',cashier)).status,400);
  assert.equal((await http(path+'/checks?day='+day+'&before='+encodeURIComponent('A'.repeat(73)),cashier)).status,400);
  assert.equal((await http(path+'/checks?day=2024-02-30',cashier)).status,400);
  assert.equal((await http(path+'/checks?restaurantId='+elsewhere.r.id,cashier)).status,400);
  assert.equal((await http(path+'/checks'+q,waiter)).status,403);
  assert.equal((await http(path+'/checks'+q)).status,401);
  assert.match(end.headers.get('cache-control')??'',/no-store/);
  assert.ok(end.body.checks.every((row:{requestKey?:string;recordedById?:string})=>!row.requestKey&&!row.recordedById));
  const latestTied=(await http(weekPath,cashier)).body.days[0].check;
  assert.deepEqual(latestTied,afterNewPayment);
  const checkedAgain=await http(path+'/checks',cashier,{day,requestKey:randomUUID(),displayedRevision:later.body.revision,counts:{cash:8500,terminal:null,online:null},note:''});
  assert.equal(checkedAgain.status,201);
  const replaced=(await http(weekPath,cashier)).body.days[0].check;
  assert.deepEqual(replaced.observed,{measured:['cash'],variances:[]});
  assert.deepEqual(replaced.changedChannels,[]);
  // Enabled source predicate is stricter than the database collation: new demo/case variants do not invalidate this cash count.
  await pay(order.id,'10','0','REGISTER-CASH',false,b);await pay(order.id,'10','0','register-cash',true,b);
  assert.deepEqual((await http(weekPath,cashier)).body.days[0].check.changedChannels,[]);
  // The same instant and day can have multiple checks. Match the daily history's id tie-break (z > a).
  for(const [id,obs] of [['week-a-'+savedId,{differences:[]}],['week-z-'+savedId,check.observation]] as const)
    await prisma.dailyClosingCheck.create({data:{id,restaurantId:here.r.id,businessDay:'2024-02-29',requestKey:randomUUID(),recordedById:original.recordedById,recordedByName:'Do not disclose',observation:obs,snapshot:check.snapshot,createdAt:b}});
  const previous=(await http(weekPath,cashier)).body.days[2];assert.equal(previous.day,'2024-02-29');
  assert.deepEqual(previous.check.observed,lastCheck.observed);assert.deepEqual(previous.check.changedChannels,['cash']);
  // Invalid earlier snapshot cannot pass as balanced or as unchanged.
  await prisma.dailyClosingCheck.create({data:{restaurantId:here.r.id,businessDay:'2024-03-01',requestKey:randomUUID(),recordedById:original.recordedById,recordedByName:'Private',observation:{differences:[]},snapshot:{},createdAt:b}});
  const unreadable=(await http(weekPath,cashier)).body.days[1].check;
  assert.equal(unreadable.observed,null);assert.equal(unreadable.changedChannels,null);

});


test('an owner report stays consistent when a new collection lands between its first and last reads',async()=>{
 const kitchen=await site();
 const ticket=await bill(kitchen,'Örnek','40.00','0','0');
 await pay(ticket.id,'10.00','0.25','register-cash',false,b);
 const window=range('2024-03-02');
 await prisma.$transaction(async tx=>{
  const before=await reportSummary(tx,kitchen.r.id,window);
  assert.equal(before.totalRevenue,10);
  // This writer uses a different database connection, never the transaction's connection.
  await pay(ticket.id,'30.00','0.75','register-terminal',false,b);
  const snapshot=await reportOverview(tx,kitchen.r.id,window);
  assert.equal(snapshot.summary.totalRevenue,10);
  assert.deepEqual(snapshot.days.map(r=>[r.totalRevenue,r.tipTotal]),[[10,0.25]]);
  assert.deepEqual(snapshot.tables.map(r=>r.revenue),[10]);
  assert.deepEqual(snapshot.methods.map(r=>r.total),[10]);
  assert.equal(snapshot.products.length,0); // the 40-lira closed bill was not yet fully collected in this snapshot
 },{isolationLevel:'RepeatableRead'});
 const after=await reportOverview(prisma,kitchen.r.id,window);
 assert.equal(after.summary.totalRevenue,40);assert.equal(after.summary.tipTotal,1);
 assert.equal(after.products[0].revenue,40);
});

test('cashier drill-down reconciles every minor unit, without mixing unsupported sources, currencies or restaurants',async()=>{
  const {closingEntries,ledgerInput,collectionGroups,LedgerRequestError} = await import('../src/services/closing-ledger.js');
  const {summarizeCollections} = await import('../src/services/day-close.js');
  const r=await site(),x=await site();
  const o=await bill(r,'Test tabağı','60','0','0'), other=await bill(x,'Dış kayıt','10','0','0');
  // Different local receipts share exactly one timestamp; the page boundary is stable by ID.
  let principal=0,tip=0;
  const expectGross:number[]=[];
  for(let i=1;i<=29;i++){
    await pay(o.id,(i/100).toFixed(2),'0.01','register-cash',i%2===1?false:null,b);
    principal+=i;tip+=1;expectGross.push(i+1);
  }
  const privateRow=await pay(other.id,'10.00','2','register-cash',false,b);
  await pay(o.id,'1.01','0.01','register-terminal',false,b);
  await pay(o.id,'4','2','iyzico',false,b); // local synthetic fixture, never a provider call
  await pay(o.id,'8','1','cash-register',null,b);
  await pay(o.id,'100','1','register-cash',true,b); await pay(o.id,'100','1','iyzico',null,b);
  await pay(o.id,'20','1','register-cash',false,b,'EUR');await pay(o.id,'70','1','register-cash',false,a);
  await pay(o.id,'12','1','register-cash',false,b,'TRY','REFUNDED');
  // Case-insensitive SQL must not silently reclassify these as verified Turkish-lira sources.
  await pay(o.id,'50','0','Register-CASH',false,b);
  await pay(o.id,'60','0','register-cash',false,b,'try');
  const day='2024-03-02',channel='cash',basis=[29,principal,tip].join(':');
  const input=(more:Record<string,string>={})=>{const {basis:displayed=basis,...other}=more;return ledgerInput({day,channel,...other},displayed);};
  const snapshot=summarizeCollections(await collectionGroups(prisma,r.r.id,input().window));
  assert.deepEqual(snapshot.buckets.find(k=>k.channel==='cash'),{
    channel:'cash',count:29,principalCents:principal,tipCents:tip,grossCents:principal+tip,
  });
  assert.equal(snapshot.otherCurrencyCount,2);
  const {currentClosingCsv}=await import('../../src/features/closing/closing-display.js');
  const {decimalCents}=await import('../../src/features/closing/closing-csv.js');
  const exportText=currentClosingCsv({...snapshot,day,timeZone:'Europe/Istanbul',revision:'synthetic',generatedAt:b.toISOString(),openAttempts:0,refundedCollectionCount:1,checks:[],nextCheckCursor:null},{cash:0,terminal:99,online:null});
  assert.ok(exportText.startsWith('\uFEFF'));
  assert.match(exportText,/Tahsilat toplamına dahil brüt/);
  assert.match(exportText,/"Nakit";"29";"Dahil";"4,35";"0,29";"4,64";"4,64";"0,00";"-4,64"/);
  assert.match(exportText,/"Fiziksel POS";"1";"Dahil";"1,01";"0,01";"1,02";"1,02";"0,99";"-0,03"/);
  assert.match(exportText,/"Çevrim içi";"1";"Dahil";"4,00";"2,00";"6,00";"6,00";"";""/);
  assert.match(exportText,/"Test \/ sandbox";"1";"Hariç; test kaydı";"100,00";"1,00";"101,00";"0,00";"";""/);
  assert.match(exportText,/"Kanalı belirtilmemiş";"1";"Dahil; nakit\/POS ayrımı yok";"8,00";"1,00";"9,00";"9,00";"";""/);
  assert.match(exportText,/"Ortamı doğrulanamayan";"2";"Hariç; ortam doğrulanmadı";"150,00";"1,00";"151,00";"0,00";"";""/);
  assert.equal(decimalCents(Number.MAX_SAFE_INTEGER),'90071992547409,91');
  assert.equal(decimalCents(-7),'-0,07'); assert.equal(decimalCents(null),'');
  assert.throws(()=>decimalCents(0.1),RangeError);
  assert.equal(snapshot.buckets.find(k=>k.channel==='unverified')!.grossCents,15100);
  const view=await reportSummary(prisma,r.r.id,range(day));
  assert.equal(Math.round(view.totalRevenue*100),principal+101+400+800);
  assert.equal(Math.round(view.tipTotal*100),tip+1+200+100);
  const first=await closingEntries(prisma,r.r.id,input());
  assert.equal(first.count,29); assert.equal(first.grossCents,principal+tip);
  assert.equal(first.entries.length,25);assert.ok(first.nextCursor);
  const second=await closingEntries(prisma,r.r.id,input({before:first.nextCursor!}));
  assert.equal(second.nextCursor,null);assert.equal(second.entries.length,4);
  const all=[...first.entries,...second.entries];
  assert.deepEqual(all.map(v=>v.grossCents).sort((a,b)=>a-b),expectGross);
  assert.ok(all.every(v=>v.at===b.toISOString()&&v.tableCode==='1'&&v.tipCents===1));
  assert.deepEqual(Object.keys(all[0]).sort(),['at','grossCents','principalCents','tableCode','tipCents'].sort());
  assert.equal((await closingEntries(prisma,r.r.id,input({channel:'online',basis:'1:400:200'}))).count,1);
  assert.equal((await closingEntries(prisma,r.r.id,input({channel:'terminal',basis:'1:101:1'}))).count,1);
  await assert.rejects(closingEntries(prisma,r.r.id,input({before:privateRow.id})),e=>e instanceof LedgerRequestError&&e.status===400);
  await assert.rejects(closingEntries(prisma,r.r.id,input({before:'other-receipt'})),e=>e instanceof LedgerRequestError&&e.status===400);
  await pay(o.id,'0.10','0','register-cash',false,b);
  await assert.rejects(closingEntries(prisma,r.r.id,input()),e=>e instanceof LedgerRequestError&&e.status===409);
  assert.throws(()=>input({channel:'demo'}));assert.throws(()=>input({day:'2024-02-30'}));assert.throws(()=>input({basis:'0:0'}));
  assert.throws(()=>input({extra:'x'}));assert.throws(()=>input({before:'0'.repeat(73)}));
});
