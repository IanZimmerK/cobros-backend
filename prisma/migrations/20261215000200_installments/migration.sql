BEGIN;
ALTER TABLE "Debt" ADD COLUMN "installmentPlanId" TEXT, ADD COLUMN "installmentNumber" INTEGER, ADD COLUMN "installmentCount" INTEGER;
CREATE UNIQUE INDEX "Debt_installmentPlanId_installmentNumber_key" ON "Debt"("installmentPlanId","installmentNumber");
COMMIT;
