-- Modelo de cobranza: deudas, pagos, imputaciones y comprobantes.

-- CreateEnum
CREATE TYPE "DebtStatus" AS ENUM ('OPEN', 'PARTIAL', 'PAID', 'CANCELED');

-- CreateEnum
CREATE TYPE "DebtSource" AS ENUM ('MANUAL', 'IMPORT', 'MONTHLY_CLOSE');

-- CreateEnum
CREATE TYPE "PaymentSource" AS ENUM ('MERCADOPAGO', 'MANUAL');

-- CreateEnum
CREATE TYPE "PaymentMatchStatus" AS ENUM ('UNMATCHED', 'PARTIAL', 'MATCHED', 'IGNORED');

-- CreateEnum
CREATE TYPE "AllocationMethod" AS ENUM ('EXACT_AMOUNT', 'RECEIPT_CODE', 'AMOUNT_AND_TIME', 'MANUAL');

-- CreateEnum
CREATE TYPE "ReceiptSource" AS ENUM ('WHATSAPP', 'UPLOAD');

-- CreateEnum
CREATE TYPE "ReceiptStatus" AS ENUM ('PENDING', 'READ', 'MATCHED', 'NEEDS_REVIEW', 'FAKE', 'REUSED', 'REJECTED');

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "paymentTermDays" INTEGER,
ADD COLUMN     "remindersPaused" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "taxId" TEXT;

-- CreateTable
CREATE TABLE "Debt" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "concept" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "expectedCents" INTEGER NOT NULL,
    "paidCents" INTEGER NOT NULL DEFAULT 0,
    "status" "DebtStatus" NOT NULL DEFAULT 'OPEN',
    "source" "DebtSource" NOT NULL DEFAULT 'MANUAL',
    "issuedAt" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueDate" DATE NOT NULL,
    "period" TEXT,
    "externalRef" TEXT,
    "notes" TEXT,
    "paidAt" TIMESTAMP(3),
    "canceledAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Debt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "source" "PaymentSource" NOT NULL,
    "providerPaymentId" TEXT,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'ARS',
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "operationCode" TEXT,
    "operationType" TEXT,
    "paymentMethodId" TEXT,
    "channel" TEXT,
    "payerName" TEXT,
    "payerEmail" TEXT,
    "payerTaxId" TEXT,
    "customerId" TEXT,
    "matchStatus" "PaymentMatchStatus" NOT NULL DEFAULT 'UNMATCHED',
    "allocatedCents" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Allocation" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "debtId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "method" "AllocationMethod" NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedAt" TIMESTAMP(3),
    "reversedById" TEXT,

    CONSTRAINT "Allocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Receipt" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "source" "ReceiptSource" NOT NULL,
    "status" "ReceiptStatus" NOT NULL DEFAULT 'PENDING',
    "mediaAssetId" TEXT,
    "mimeType" TEXT,
    "fromPhone" TEXT,
    "customerId" TEXT,
    "amountCents" INTEGER,
    "paidAt" TIMESTAMP(3),
    "payerName" TEXT,
    "payerTaxId" TEXT,
    "bankName" TEXT,
    "operationCode" TEXT,
    "normalizedCode" TEXT,
    "confidence" DOUBLE PRECISION,
    "extraction" JSONB,
    "paymentId" TEXT,
    "reviewNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Receipt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Customer_businessId_taxId_idx" ON "Customer"("businessId", "taxId");

-- CreateIndex
CREATE INDEX "Debt_businessId_status_dueDate_idx" ON "Debt"("businessId", "status", "dueDate");

-- CreateIndex
CREATE INDEX "Debt_businessId_customerId_idx" ON "Debt"("businessId", "customerId");

-- CreateIndex
CREATE INDEX "Debt_businessId_expectedCents_idx" ON "Debt"("businessId", "expectedCents");

-- CreateIndex
CREATE INDEX "Payment_businessId_matchStatus_receivedAt_idx" ON "Payment"("businessId", "matchStatus", "receivedAt");

-- CreateIndex
CREATE INDEX "Payment_businessId_amountCents_idx" ON "Payment"("businessId", "amountCents");

-- CreateIndex
CREATE INDEX "Payment_businessId_operationCode_idx" ON "Payment"("businessId", "operationCode");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_businessId_source_providerPaymentId_key" ON "Payment"("businessId", "source", "providerPaymentId");

-- CreateIndex
CREATE INDEX "Allocation_businessId_idx" ON "Allocation"("businessId");

-- CreateIndex
CREATE INDEX "Allocation_paymentId_idx" ON "Allocation"("paymentId");

-- CreateIndex
CREATE INDEX "Allocation_debtId_idx" ON "Allocation"("debtId");

-- CreateIndex
CREATE INDEX "Receipt_businessId_status_createdAt_idx" ON "Receipt"("businessId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "Receipt_businessId_normalizedCode_idx" ON "Receipt"("businessId", "normalizedCode");

-- CreateIndex
CREATE INDEX "Receipt_paymentId_idx" ON "Receipt"("paymentId");

-- Monto único: dos deudas abiertas de un negocio nunca piden el mismo importe.
CREATE UNIQUE INDEX "Debt_open_expected_amount" ON "Debt"("businessId", "expectedCents") WHERE "status" IN ('OPEN', 'PARTIAL');

-- Importes no negativos y coherentes.
ALTER TABLE "Debt" ADD CONSTRAINT "Debt_amounts_check" CHECK ("amountCents" > 0 AND "expectedCents" > 0 AND "paidCents" >= 0);
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_amounts_check" CHECK ("amountCents" > 0 AND "allocatedCents" >= 0 AND "allocatedCents" <= "amountCents");
ALTER TABLE "Allocation" ADD CONSTRAINT "Allocation_amount_check" CHECK ("amountCents" > 0);

-- AddForeignKey
ALTER TABLE "Debt" ADD CONSTRAINT "Debt_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Debt" ADD CONSTRAINT "Debt_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Allocation" ADD CONSTRAINT "Allocation_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Allocation" ADD CONSTRAINT "Allocation_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Allocation" ADD CONSTRAINT "Allocation_debtId_fkey" FOREIGN KEY ("debtId") REFERENCES "Debt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Receipt" ADD CONSTRAINT "Receipt_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Receipt" ADD CONSTRAINT "Receipt_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Receipt" ADD CONSTRAINT "Receipt_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
