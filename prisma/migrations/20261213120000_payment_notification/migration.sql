-- CreateEnum
CREATE TYPE "PaymentNotificationKind" AS ENUM ('PAID', 'FAILED', 'EXPIRED', 'REVIEW', 'REVIEW_TEAM');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('SMS', 'EMAIL');

-- CreateEnum
CREATE TYPE "NotificationDelivery" AS ENUM ('SENT', 'FAILED');

-- CreateTable
CREATE TABLE "PaymentNotification" (
    "id" TEXT NOT NULL,
    "paymentRef" TEXT NOT NULL,
    "kind" "PaymentNotificationKind" NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "status" "NotificationDelivery" NOT NULL DEFAULT 'SENT',
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentNotification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentNotification_paymentRef_kind_key" ON "PaymentNotification"("paymentRef", "kind");

