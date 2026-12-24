// Shared with the real checkout's posted-principal rule; binary currency comparison matches JS strict equality.
export const openBillReceiptMismatchQuery = `SELECT 1 FROM orders o LEFT JOIN (
    SELECT orderId,SUM(amount) amount, SUM(CASE WHEN BINARY currency<>BINARY 'TRY' OR processedAt IS NULL THEN 1 ELSE 0 END) unusable
    FROM payments WHERE status='SUCCESS' GROUP BY orderId
  ) p ON p.orderId=o.id WHERE o.status IN ('OPEN','PARTIALLY_PAID','PENDING_PAYMENT')
    AND (o.paidTotal<>COALESCE(p.amount,0) OR COALESCE(p.unusable,0)<>0) LIMIT 1`;

/** Read-only rollout checks for legacy data. Deliberately reports labels only, not tenant or payment IDs. */
export async function inspectLegacyIntegrity(db, tables) {
  const checks = [
    ['session-table tenant', ['table_sessions','tables'], 'FROM table_sessions s INNER JOIN tables t ON t.id=s.tableId WHERE s.restaurantId<>t.restaurantId'],
    ['order-session tenant', ['orders','table_sessions'], 'FROM orders o INNER JOIN table_sessions s ON s.id=o.sessionId WHERE o.restaurantId<>s.restaurantId'],
    ['request-visit tenant', ['order_requests','table_sessions'], 'FROM order_requests r INNER JOIN table_sessions s ON s.id=r.tableSessionId WHERE r.restaurantId<>s.restaurantId'],
    ['request-order visit', ['order_requests','orders'], 'FROM order_requests r INNER JOIN orders o ON o.id=r.orderId WHERE r.tableSessionId<>o.sessionId OR r.restaurantId<>o.restaurantId'],
    ['option-menu tenant', ['menu_option_groups','menu_items'], 'FROM menu_option_groups g INNER JOIN menu_items i ON i.id=g.menuItemId WHERE g.restaurantId<>i.restaurantId'],
    ['menu-category tenant', ['menu_items','menu_categories'], 'FROM menu_items i INNER JOIN menu_categories c ON c.id=i.categoryId WHERE i.restaurantId<>c.restaurantId'],
    ['table-action tenant/visit', ['table_actions','tables','table_sessions'], 'FROM table_actions a INNER JOIN tables t ON t.id=a.tableId LEFT JOIN table_sessions s ON s.id=a.sessionId WHERE a.restaurantId<>t.restaurantId OR s.tableId<>a.tableId OR s.restaurantId<>a.restaurantId'],
    ['allocation-order association', ['payment_allocations','payments','order_items'], 'FROM payment_allocations a INNER JOIN payments p ON p.id=a.paymentId INNER JOIN order_items i ON i.id=a.orderItemId WHERE p.orderId<>i.orderId'],
    ['order-item menu tenant', ['order_items','orders','menu_items'], 'FROM order_items i INNER JOIN orders o ON o.id=i.orderId INNER JOIN menu_items m ON m.id=i.menuItemId WHERE o.restaurantId<>m.restaurantId'],
    ['stored payable balance', ['orders'], "FROM orders WHERE status <> 'CANCELLED' AND (paidTotal < 0 OR remaining < 0 OR total < 0 OR paidTotal > total OR remaining <> total - paidTotal)"],
    ['paid item quantity', ['order_items'], 'FROM order_items WHERE quantity <= 0 OR paidQuantity < 0 OR paidQuantity > quantity'],
    ['multiple open visits for one table', ['table_sessions'], "FROM table_sessions WHERE status='OPEN' GROUP BY tableId HAVING COUNT(*)>1"],
    ['multiple open bills for one visit', ['orders'], "FROM orders WHERE status IN ('OPEN','PARTIALLY_PAID','PENDING_PAYMENT') GROUP BY sessionId HAVING COUNT(*)>1"],
  ];
  const failed=[];
  for (const [label, requires, from] of checks) {
    if (!requires.every(name=>tables.has(name))) continue;
    // SQL is a closed list of source constants; never interpolate operator or application input.
    if ((await db.query(`SELECT 1 ${from} LIMIT 1`)).length) failed.push(label);
  }
  return failed;
}
