import { Router } from 'express';
import {prisma} from '../lib/prisma.js';
import {allowRoles,staffOf} from '../middleware/admin-auth.js';
import {dayCloseRouter} from './day-close.controller.js';
import {reportRange,reportOverview,reportSummary,dailyRevenue,productSales,tablePerformance,paymentMethods} from '../services/management-reports.js';
export const reportsRouter=Router();
reportsRouter.use(allowRoles('OWNER','CASHIER'));
reportsRouter.use('/closing',dayCloseRouter);
const routes=[['/overview',reportOverview],['/summary',reportSummary],['/daily-revenue',dailyRevenue],['/product-sales',productSales],['/table-performance',tablePerformance],['/payment-methods',paymentMethods]] as const;
for(const [path,report] of routes){
 reportsRouter.get(path,async(req,res,next)=>{
  try{
   const w=reportRange(req.query), id=staffOf(req).restaurantId;
   // A single overview request reads all five displays from the same database snapshot.
   const data=await prisma.$transaction(async(tx)=>await report(tx,id,w),{isolationLevel:'RepeatableRead',timeout:15000});
   res.json(data);
  }catch(error){next(error);}
 });
}
