-- Narrow status + time ranges for daily collections, unresolved checkouts and refund review.
-- InnoDB appends the primary key to secondary indexes; no redundant id copy is needed here.
ALTER TABLE `payments`
    ADD INDEX `payments_status_createdAt_idx` (`status`, `createdAt`),
    ADD INDEX `payments_status_processedAt_idx` (`status`, `processedAt`);
