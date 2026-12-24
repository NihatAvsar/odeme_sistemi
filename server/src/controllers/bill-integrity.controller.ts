import { type RequestHandler } from 'express';
import { prisma } from '../lib/prisma.js';
import { staffOf } from '../middleware/admin-auth.js';
import { readBillIntegrity } from '../services/ledger-reading.js';

/** Called after staff authentication and explicit cashier/owner authorization. */
export const billIntegrity: RequestHandler = async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.vary('Cookie');
  const { tableId, orderId } = req.params;
  if (
    typeof tableId !== 'string' ||
    !tableId.length ||
    tableId.length > 128 ||
    typeof orderId !== 'string' ||
    !orderId.length ||
    orderId.length > 128 ||
    Object.keys(req.query).length
  ) {
    res.status(400).json({ message: 'Yalnızca seçili masa ve adisyon kontrol edilebilir.' });
    return;
  }
  try {
    const report = await readBillIntegrity(prisma, staffOf(req).restaurantId, tableId, orderId);
    if (!report) {
      res.status(404).json({ message: 'Adisyon bulunamadı.' });
      return;
    }
    res.json(report);
  } catch (error) {
    next(error);
  }
};
