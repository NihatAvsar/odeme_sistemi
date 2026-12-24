import {Router} from 'express';
import {prisma} from '../lib/prisma.js';
import {staffOf,allowRoles} from '../middleware/admin-auth.js';
export const overviewRouter=Router();
overviewRouter.use(allowRoles('OWNER','CASHIER','WAITER'));
overviewRouter.get('/',async(req,res,next)=>{
 try{
  const restaurantId=staffOf(req).restaurantId;
  const snapshot=await prisma.$transaction(async(tx)=>{
   const [tables,requests,actions,notes]=await Promise.all([
    tx.table.findMany({where:{restaurantId},select:{id:true,code:true,name:true,status:true}}),
    tx.$queryRaw<{tableId:string;num:bigint}[]>`SELECT s.tableId,COUNT(*) AS num FROM order_requests q JOIN table_sessions s ON s.id=q.tableSessionId AND s.restaurantId=q.restaurantId
      WHERE q.restaurantId=${restaurantId} AND q.status='PENDING_APPROVAL' AND s.status='OPEN' GROUP BY s.tableId`,
    tx.tableAction.groupBy({by:['tableId','type'],where:{restaurantId,status:{in:['OPEN','ACKNOWLEDGED']}},_count:{_all:true}}),
    tx.tableAction.findMany({where:{restaurantId,table:{restaurantId},type:'SEND_NOTE',status:{in:['OPEN','ACKNOWLEDGED']}},take:3,orderBy:[{createdAt:'desc'},{id:'desc'}],select:{id:true,message:true,table:{select:{code:true}}}}),
   ]);
   const byTable=new Map(tables.map(t=>[t.id,{...t,requests:0,waiterCalls:0,billRequests:0,notes:0}]));
   for(const row of requests){const t=byTable.get(row.tableId);if(t)t.requests=Number(row.num);}
   for(const row of actions){const t=byTable.get(row.tableId);if(!t)continue;t[row.type==='CALL_WAITER'?'waiterCalls':row.type==='REQUEST_BILL'?'billRequests':'notes']=row._count._all;}
   return {tables:[...byTable.values()],recentNotes:notes.map(n=>({id:n.id,tableCode:n.table.code,text:n.message??''}))};
  },{isolationLevel:'RepeatableRead'});
  res.json(snapshot);
 }catch(e){next(e);}
});
