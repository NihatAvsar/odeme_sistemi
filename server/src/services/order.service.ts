import { prisma } from '../lib/prisma.js';

export class OrderService {
  async getOrderSummary(orderId: string) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });

    if (!order) {
      throw new Error('Order not found');
    }

    return order;
  }
}

export const orderService = new OrderService();
