-- Atomic UNIQUE conversion is deliberately first. Duplicate real provider tokens stop the
-- migration without deleting, merging or reassigning a single financial row.
ALTER TABLE `payments`
    DROP INDEX `payments_provider_providerRef_idx`,
    MODIFY `providerRef` VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    ADD COLUMN `providerPaymentId` VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    ADD COLUMN `providerTransactionId` VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    ADD COLUMN `requestHash` CHAR(64) NULL,
    ADD COLUMN `redirectUrl` TEXT NULL,
    ADD COLUMN `isTest` BOOLEAN NULL,
    ADD UNIQUE INDEX `payments_provider_providerRef_key` (`provider`, `providerRef`),
    ADD UNIQUE INDEX `payments_provider_providerPaymentId_key` (`provider`, `providerPaymentId`),
    ADD UNIQUE INDEX `payments_provider_providerTransactionId_key` (`provider`, `providerTransactionId`);

-- QR paths are opaque and case-sensitive, including prior Unicode tokens.
ALTER TABLE `tables` MODIFY `qrToken` VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL;

-- Disable old defaults and settings without rewriting historical orders, receipts or tips.
ALTER TABLE `restaurant_settings` MODIFY `serviceFeeValue` DECIMAL(10, 2) NOT NULL DEFAULT 0,
    MODIFY `isServiceFeeEnabled` BOOLEAN NOT NULL DEFAULT false;
UPDATE `restaurant_settings` SET `serviceFeeValue` = 0, `isServiceFeeEnabled` = false,
    `updatedAt` = CURRENT_TIMESTAMP(3) WHERE `serviceFeeValue` <> 0 OR `isServiceFeeEnabled` <> false;

-- CreateTable
CREATE TABLE `staff_accounts` (
    `id` VARCHAR(191) NOT NULL,
    `restaurantId` VARCHAR(191) NOT NULL,
    `username` VARCHAR(191) NOT NULL,
    `displayName` VARCHAR(191) NOT NULL,
    `passwordHash` VARCHAR(255) NOT NULL,
    `role` ENUM('OWNER', 'CASHIER', 'WAITER', 'KITCHEN') NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `staff_accounts_restaurantId_username_key`(`restaurantId`, `username`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `staff_sessions` (
    `id` VARCHAR(191) NOT NULL,
    `staffId` VARCHAR(191) NOT NULL,
    `tokenHash` CHAR(64) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `staff_sessions_tokenHash_key`(`tokenHash`),
    INDEX `staff_sessions_staffId_idx`(`staffId`),
    INDEX `staff_sessions_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `table_guest_sessions` (
    `id` VARCHAR(191) NOT NULL,
    `tableSessionId` VARCHAR(191) NOT NULL,
    `tokenHash` CHAR(64) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `table_guest_sessions_tokenHash_key`(`tokenHash`),
    INDEX `table_guest_sessions_tableSessionId_idx`(`tableSessionId`),
    INDEX `table_guest_sessions_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `daily_closing_checks` (
    `id` VARCHAR(191) NOT NULL,
    `restaurantId` VARCHAR(191) NOT NULL,
    `businessDay` CHAR(10) NOT NULL,
    `requestKey` VARCHAR(72) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `recordedById` VARCHAR(191) NOT NULL,
    `recordedByName` VARCHAR(120) NOT NULL,
    `observation` JSON NOT NULL,
    `snapshot` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `daily_closing_checks_restaurantId_businessDay_createdAt_idx`(`restaurantId`, `businessDay`, `createdAt`),
    UNIQUE INDEX `daily_closing_checks_restaurantId_requestKey_key`(`restaurantId`, `requestKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `staff_accounts` ADD CONSTRAINT `staff_accounts_restaurantId_fkey` FOREIGN KEY (`restaurantId`) REFERENCES `restaurants`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `staff_sessions` ADD CONSTRAINT `staff_sessions_staffId_fkey` FOREIGN KEY (`staffId`) REFERENCES `staff_accounts`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `table_guest_sessions` ADD CONSTRAINT `table_guest_sessions_tableSessionId_fkey` FOREIGN KEY (`tableSessionId`) REFERENCES `table_sessions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `daily_closing_checks` ADD CONSTRAINT `daily_closing_checks_restaurantId_fkey` FOREIGN KEY (`restaurantId`) REFERENCES `restaurants`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
