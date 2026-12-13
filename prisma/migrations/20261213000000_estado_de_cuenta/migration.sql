-- Link público de estado de cuenta por cliente.

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "statementToken" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Customer_statementToken_key" ON "Customer"("statementToken");
