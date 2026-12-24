import {Prisma} from '@prisma/client';
import {dayRange,reportMinor} from './day-close.js';
import {PaymentError} from './payment-domain.js';

type ReportQuery = {from?:unknown;to?:unknown;fromDay?:unknown;toDay?:unknown};
const DAY = 86_400_000;
const invalid=()=>new PaymentError('INVALID_REPORT_RANGE','En fazla 93 gün içeren geçerli bir Türkiye tarih aralığı seçin.',400);
export function reportRange(q:ReportQuery, now=new Date()){
  let from:Date,end:Date;
  try{
    if(q.from!==undefined||q.to!==undefined){
      if(q.fromDay!==undefined||q.toDay!==undefined)throw invalid();
      // Old integrations used ISO UTC timestamps and an inclusive upper bound.
      const instant=(x:unknown)=>{
        if(typeof x!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(x))throw invalid();
        const d=new Date(x);
        if(!Number.isFinite(+d)||d.toISOString().replace('.000Z','Z')!==x.replace('.000Z','Z'))throw invalid();
        return d;
      };
      from=instant(q.from);end=new Date(+instant(q.to)+1);
    }else{
      if((q.fromDay===undefined)!==(q.toDay===undefined))throw invalid();
      from=dayRange(q.fromDay,now).start;end=dayRange(q.toDay,now).end;
    }
    if(+end<=+from||+end-+from>93*DAY||from<new Date('2016-12-31T21:00:00Z')||end>dayRange(undefined,now).end)throw invalid();
  }catch{throw invalid();}
  return {from,end};
}
// Query fragments contain no user-provided identifiers or SQL text. Test and unknown settlement
// provenance must be excluded from *every* view, not just hidden by a presentation label.
// Use byte-exact canonical tokens: the default database collation otherwise treats
// several nonstandard legacy source/currency spellings as the same verified payment.
const recognized=Prisma.sql`CAST(p.currency AS BINARY)='TRY' AND COALESCE(p.isTest,0)=0 AND
  (CAST(p.provider AS BINARY) IN ('register-cash','register-terminal','cash-register') OR (CAST(p.provider AS BINARY)='iyzico' AND p.isTest IS FALSE))`;
const scope=(id:string,w:ReturnType<typeof reportRange>)=>Prisma.sql`
  o.restaurantId=${id} AND p.status='SUCCESS' AND p.processedAt >= ${w.from} AND p.processedAt < ${w.end} AND ${recognized}`;
const closed=(id:string,w:ReturnType<typeof reportRange>)=>Prisma.sql`
  o.restaurantId=${id} AND o.status='PAID' AND o.remaining=0 AND o.closedAt >= ${w.from} AND o.closedAt < ${w.end}
  AND EXISTS (SELECT 1 FROM payments p WHERE p.orderId=o.id AND p.status='SUCCESS')
  AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.orderId=o.id AND
      (p.status='REFUNDED' OR (p.status='SUCCESS' AND NOT (${recognized}))))
  AND (SELECT COALESCE(SUM(p.amount),0) FROM payments p WHERE p.orderId=o.id AND p.status='SUCCESS')=o.total`;
type Count=bigint|number|Prisma.Decimal;
type Amount=Prisma.Decimal|string|number|null;
function n(v:Count){
 const x=Number(v);if(!Number.isSafeInteger(x)||x<0)throw new RangeError('Rapor adedi sınırı aşıldı.');return x;
}
const lira=(v:Amount)=>reportMinor(v)/100;
const mean=(v:Amount,num:number)=>num===0?0:Math.round(reportMinor(v)/num)/100;
type Tx=Prisma.TransactionClient;
type Window=ReturnType<typeof reportRange>;
export async function reportSummary(db:Tx,id:string,w:Window){
 const [row]=await db.$queryRaw<{principal:Amount;tip:Amount;payCount:Count;orders:Count}[]>`
  SELECT SUM(p.amount) AS principal,SUM(p.tipAmount) AS tip,COUNT(*) AS payCount,COUNT(DISTINCT p.orderId) AS orders
  FROM payments p JOIN orders o ON o.id=p.orderId WHERE ${scope(id,w)}`;
 const [bills]=await db.$queryRaw<{discount:Amount;fee:Amount;num:Count}[]>`
  SELECT SUM(o.discount) AS discount,SUM(o.serviceFee) AS fee,COUNT(*) AS num FROM orders o WHERE ${closed(id,w)}`;
 return {from:w.from.toISOString(),to:new Date(+w.end-1).toISOString(),timezone:'Europe/Istanbul',currency:'TRY',
   totalRevenue:lira(row.principal),tipTotal:lira(row.tip),paymentCount:n(row.payCount),orderCount:n(row.orders),
   averageCheck:mean(row.principal,n(row.orders)),closedOrderCount:n(bills.num),discountTotal:lira(bills.discount),serviceFeeTotal:lira(bills.fee)};
}
export async function dailyRevenue(db:Tx,id:string,w:Window){
 const rows=await db.$queryRaw<{dayKey:string;principal:Amount;tip:Amount;num:Count}[]>`
  SELECT DATE_FORMAT(DATE_ADD(p.processedAt, INTERVAL 3 HOUR),'%Y-%m-%d') AS dayKey,SUM(p.amount) AS principal,SUM(p.tipAmount) AS tip,COUNT(*) AS num
  FROM payments p JOIN orders o ON o.id=p.orderId WHERE ${scope(id,w)} GROUP BY dayKey ORDER BY dayKey`;
 return rows.map(r=>({date:r.dayKey,totalRevenue:lira(r.principal),tipTotal:lira(r.tip),paymentCount:n(r.num)}));
}
export async function productSales(db:Tx,id:string,w:Window){
 const rows=await db.$queryRaw<{menuItemId:string|null;name:string;qty:Count;gross:Amount}[]>`
  SELECT i.menuItemId,i.nameSnapshot AS name,SUM(i.quantity) AS qty,SUM(i.lineTotal) AS gross
  FROM orders o JOIN order_items i ON i.orderId=o.id WHERE ${closed(id,w)} AND i.status<>'CANCELLED'
  GROUP BY i.menuItemId,i.nameSnapshot ORDER BY gross DESC,name ASC,i.menuItemId ASC`;
 return rows.map(r=>({menuItemId:r.menuItemId,name:r.name,quantity:n(r.qty),revenue:lira(r.gross)}));
}
export async function tablePerformance(db:Tx,id:string,w:Window){
 const rows=await db.$queryRaw<{tableId:string;tableCode:string;tableName:string|null;visits:Count;num:Count;principal:Amount}[]>`
  SELECT t.id AS tableId,t.code AS tableCode,t.name AS tableName,COUNT(DISTINCT s.id) AS visits,COUNT(*) AS num,SUM(p.amount) AS principal
  FROM payments p JOIN orders o ON o.id=p.orderId JOIN table_sessions s ON s.id=o.sessionId AND s.restaurantId=o.restaurantId
  JOIN tables t ON t.id=s.tableId AND t.restaurantId=o.restaurantId WHERE ${scope(id,w)}
  GROUP BY t.id,t.code,t.name ORDER BY principal DESC,tableCode ASC`;
 return rows.map(r=>({tableId:r.tableId,tableCode:r.tableCode,tableName:r.tableName,sessionCount:n(r.visits),paymentCount:n(r.num),revenue:lira(r.principal),averageCheck:mean(r.principal,n(r.visits))}));
}
export async function paymentMethods(db:Tx,id:string,w:Window){
 const rows=await db.$queryRaw<{provider:string;kind:string;num:Count;principal:Amount}[]>`
  SELECT p.provider,p.type AS kind,COUNT(*) AS num,SUM(p.amount) AS principal FROM payments p JOIN orders o ON o.id=p.orderId
  WHERE ${scope(id,w)} GROUP BY p.provider,p.type ORDER BY principal DESC,p.provider,p.type`;
 const labels:Record<string,string>={'register-cash':'Nakit','register-terminal':'Fiziksel POS','cash-register':'Eski kasa kaydı','iyzico':'Çevrim içi'};
 const kinds:Record<string,string>={FULL_BILL:'tam hesap',ITEM_SPLIT:'ürünle bölüşme',AMOUNT_SPLIT:'kısmi ödeme',TIP_ONLY:'bahşiş'};
 return rows.map(r=>({provider:r.provider,type:r.kind,label:(labels[r.provider]??'Diğer')+' / '+(kinds[r.kind]??'diğer'),count:n(r.num),total:lira(r.principal)}));
}

/** Invoke inside one repeatable-read transaction: KPIs and breakdowns must agree even while the cashier works. */
export async function reportOverview(db:Tx, id:string, w:Window) {
  const [summary, days, products, tables, methods] = await Promise.all([
    reportSummary(db,id,w), dailyRevenue(db,id,w), productSales(db,id,w),
    tablePerformance(db,id,w), paymentMethods(db,id,w),
  ]);
  return {summary,days,products,tables,methods};
}
