import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { closingEntries, ledgerInput, LedgerRequestError, collectionGroups } from '../services/closing-ledger.js';
import { closingWeek,closingWeekDays } from '../services/closing-week.js';
import { closingHistory, InvalidHistoryCursor, publicClosingCheck } from '../services/closing-history.js';
import { allowRoles, staffOf } from '../middleware/admin-auth.js';
import { compareCounts, dayRange, revisionOf, summarizeCollections, type ChannelCounts } from '../services/day-close.js';

export const dayCloseRouter=Router();
dayCloseRouter.use(allowRoles('OWNER','CASHIER'));
dayCloseRouter.use((_req,res,next)=>{res.set('Cache-Control','private, no-store'); next();});
type Window=ReturnType<typeof dayRange>;
const count=z.number().int().min(0).max(9_999_999_999).nullable();
const input=z.object({
 day:z.string().regex(/^20\d\d-\d\d-\d\d$/),requestKey:z.string().uuid(),displayedRevision:z.string().min(1).max(1200),
 counts:z.object({cash:count,terminal:count,online:count}).strict().refine(c=>Object.values(c).some(a=>a!==null)),
 note:z.string().trim().max(400).default(''),
}).strict();
function json(value:unknown):Prisma.InputJsonValue {
  // Serialize only fixed, prevalidated value objects; no request bodies or raw DB rows.
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}
async function ledger(tx:Prisma.TransactionClient,restaurantId:string,w:Window) {
 const scope={order:{restaurantId}};
 const period={gte:w.start,lt:w.end};
 const groups=await collectionGroups(tx,restaurantId,w);
 const openAttempts=await tx.payment.count({where:{...scope,status:{in:['INITIATED','PENDING']},createdAt:period}});
 // Lacking an external refund journal, do not treat reconciliation as net bank settlement.
 const refundedCollectionCount=await tx.payment.count({where:{...scope,status:'REFUNDED',processedAt:period}});
 const base={day:w.day,...summarizeCollections(groups),openAttempts,refundedCollectionCount};
 return {...base,revision:revisionOf(base)};
}

dayCloseRouter.get('/',async(req,res,next)=>{
 try {
  let w:Window;try{w=dayRange(req.query.day);}catch{res.status(400).json({message:'Geçerli bir Türkiye rapor günü seçin.'});return;}
  const restaurantId=staffOf(req).restaurantId;
  const data=await prisma.$transaction(async tx=>{
   const report=await ledger(tx,restaurantId,w);
   const page=await closingHistory(tx,restaurantId,w.day);
   return {...report,...page};
  },{isolationLevel:'RepeatableRead'});
  res.json({...data,timeZone:w.timeZone,generatedAt:new Date().toISOString()});
 }catch(error){next(error);}
});
// The archive is fixed to one restaurant and the seven days ending at the selected date.
dayCloseRouter.get('/week',async(req,res,next)=>{
 try{
  if(Object.keys(req.query).some(k=>k!=='endDay')){
    res.status(400).json({message:'Hafta özeti için yalnız bitiş günü seçin.'});return;
  }
  let endDay:string;
  try{endDay=closingWeekDays(req.query.endDay)[0];}catch{
    res.status(400).json({message:'Geçerli bir Türkiye rapor günü seçin.'});return;
  }
  const page=await prisma.$transaction(tx=>closingWeek(tx,staffOf(req).restaurantId,endDay),{isolationLevel:'RepeatableRead'});
  res.json({...page,readAt:new Date().toISOString()});
 }catch(error){next(error);}
});
// Fetch older saved counts without re-running the payment aggregation.
dayCloseRouter.get('/checks', async (req,res,next) => {
 try {
  if(Object.keys(req.query).some(k=>k!=='day'&&k!=='before')){
   res.status(400).json({message:'Sayım geçmişi için gün ve varsa sayfa bağlantısı kullanın.'}); return;
  }
  let w:Window;
  try { w=dayRange(req.query.day); } catch { res.status(400).json({message:'Geçerli bir Türkiye rapor günü seçin.'}); return; }
  const restaurantId=staffOf(req).restaurantId;
  const page=await prisma.$transaction(tx=>closingHistory(tx,restaurantId,w.day,req.query.before),{isolationLevel:'RepeatableRead'});
  res.json(page);
 } catch(error) {
  if(error instanceof InvalidHistoryCursor){res.status(400).json({message:'Sayım geçmişinin sayfa bağlantısı geçersiz. Raporu yenileyin.'});return;}
  next(error);
 }
});
// A cashier opens only the selected channel. No payer, basket, external reference or payment-rectification action.
dayCloseRouter.get('/entries',async(req,res,next)=>{
 try{
  const input=ledgerInput(req.query,req.get('X-Closing-Basis')),id=staffOf(req).restaurantId;
  const result=await prisma.$transaction(tx=>closingEntries(tx,id,input),{isolationLevel:'RepeatableRead'});
  res.json(result);
 }catch(error){
  if(error instanceof LedgerRequestError){res.status(error.status).json({message:error.message});return;}
  next(error);
 }
});
class ClosingConflict extends Error{}
const retryInput=(s:z.infer<typeof input>)=>JSON.stringify([s.day,s.displayedRevision,s.counts.cash,s.counts.terminal,s.counts.online,s.note]);
dayCloseRouter.post('/checks',async(req,res,next)=>{
 try{
  const parsed=input.safeParse(req.body);
  if(!parsed.success){res.status(400).json({message:'Gün, en az bir geçerli kanal sayımı ve kısa bir not kullanın.'});return;}
  const data=parsed.data;
  let w:Window;try{w=dayRange(data.day);}catch{res.status(400).json({message:'Geçersiz rapor günü.'});return;}
  const staff=staffOf(req);
  const where={restaurantId_requestKey:{restaurantId:staff.restaurantId,requestKey:data.requestKey}};
  const validateReplay=(r:{recordedById:string;businessDay:string;observation:Prisma.JsonValue;snapshot:Prisma.JsonValue})=>{
   const obs=r.observation as {counts:ChannelCounts;note:string};
   const snapshot=r.snapshot as {revision:string};
   if(r.recordedById!==staff.id || retryInput({...data,day:r.businessDay,displayedRevision:snapshot.revision,counts:obs.counts,note:obs.note})!==retryInput(data))
    throw new ClosingConflict('Bu istek kimliği daha önce farklı bir sayım için kullanıldı.');
  };
  // Duplicate submissions return the original result even if later payments changed the ledger.
  const write=async()=>{
   return prisma.$transaction(async tx=>{
    const existing=await tx.dailyClosingCheck.findUnique({where,select:{...publicClosingCheck,recordedById:true}});
    if(existing){validateReplay(existing);return {id:existing.id,replayed:true};}
    const snapshot=await ledger(tx,staff.restaurantId,w);
    if(snapshot.revision!==data.displayedRevision)throw new ClosingConflict('Rapor değişti. Güncel rakamları yeniden yükleyip kontrol edin.');
    const check=await tx.dailyClosingCheck.create({data:{
     restaurantId:staff.restaurantId,businessDay:w.day,requestKey:data.requestKey,recordedById:staff.id,recordedByName:staff.displayName,
     observation:json({counts:data.counts,note:data.note,differences:compareCounts(data.counts,snapshot)}),snapshot:json(snapshot)
    },select:{id:true}});
    return {id:check.id,replayed:false};
   },{isolationLevel:'RepeatableRead'});
  };
  let result;
  try{result=await write();}
  catch(error){
   if(!(error instanceof Prisma.PrismaClientKnownRequestError) || !['P2002','P2034'].includes(error.code))throw error;
   // A competing request can race the idempotency lookup. Retry once in a fresh transaction.
   result=await write();
  }
  res.status(result.replayed?200:201).json(result);
 }catch(error){if(error instanceof ClosingConflict){res.status(409).json({message:error.message});return;}next(error);}
});
