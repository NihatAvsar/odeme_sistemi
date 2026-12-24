import { isOpaqueToken } from '../auth/tokens.js';
import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { releaseTableIfDue } from '../services/table-release.service.js';

export const menuRouter = Router();

menuRouter.get('/:tableCode', async (req, res, next) => {
  try {
    const qrToken=req.params.tableCode;
    if(!isOpaqueToken(qrToken)){res.status(404).json({message:'Masa bulunamadı.'});return;}
    const table = await prisma.table.findFirst({
      where: {
        qrToken,
      },
      include: { restaurant: true },
    });

    if (!table || table.qrToken !== qrToken) {
      res.status(404).json({ message: 'Table not found' });
      return;
    }

    if(table.status==='RESERVED'||table.status==='DISABLED'){res.status(423).json({message:'Bu masa şu anda açık değil.'});return;}
    if (table.status === 'CLEANING') {
      if (!table.releaseAt || table.releaseAt > new Date()) {
        res.status(423).json({
          message: 'Ödeme alındı, masa 3 dakika içinde boşalacak.',
        });
        return;
      }

      const changed=await releaseTableIfDue(table.id);
      if(!changed){
        const current=await prisma.table.findFirst({where:{id:table.id,qrToken},select:{status:true,qrToken:true}});
        if(!current||current.qrToken!==qrToken||!['AVAILABLE','OCCUPIED'].includes(current.status)){
          res.status(423).json({message:'Masa henüz yeni bir ziyaret için uygun değil.'});return;
        }
      }
    }

    const categories = await prisma.menuCategory.findMany({
      where: {
        restaurantId: table.restaurantId,
        isActive: true,
      },
      orderBy: { sortOrder: 'asc' },
      include: {
        items: {
          where: { isActive: true },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            name: true,
            description: true,
            price: true,
            currency: true,
            imageUrl: true,
            isActive: true,
            isOutOfStock: true,
            optionGroups: {
              where: { isActive: true },
              orderBy: { sortOrder: 'asc' },
              include: {
                options: {
                  where: { isActive: true },
                  orderBy: { sortOrder: 'asc' },
                },
              },
            },
          },
        },
      },
    });

    res.json({ table:{id:table.id,restaurantId:table.restaurantId,name:table.name,code:table.code}, categories });
  } catch (error) {
    next(error);
  }
});
