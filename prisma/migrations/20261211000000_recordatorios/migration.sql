-- Recordatorios de vencimiento, recibos y avisos al dueño.

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "ownerDigestEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "ownerWhatsapp" TEXT,
ADD COLUMN     "receiptsEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "reminderOffsets" INTEGER[] DEFAULT ARRAY[-3, 0, 3, 7]::INTEGER[],
ADD COLUMN     "transferAlias" TEXT;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "debtId" TEXT,
ADD COLUMN     "paymentId" TEXT;

-- CreateIndex
CREATE INDEX "Notification_debtId_idx" ON "Notification"("debtId");
