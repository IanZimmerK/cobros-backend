-- CreateEnum
CREATE TYPE "BookingSource" AS ENUM ('PANEL', 'PORTAL');

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "address" TEXT,
ADD COLUMN     "cancellationWindowMinutes" INTEGER NOT NULL DEFAULT 1440,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "maxAdvanceDays" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN     "minAdvanceMinutes" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN     "onlineBookingEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "slotStepMinutes" INTEGER;

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "manageToken" TEXT,
ADD COLUMN     "source" "BookingSource" NOT NULL DEFAULT 'PANEL';

-- CreateIndex
CREATE UNIQUE INDEX "Booking_manageToken_key" ON "Booking"("manageToken");

