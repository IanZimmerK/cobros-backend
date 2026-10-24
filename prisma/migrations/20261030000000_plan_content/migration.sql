-- AlterTable
ALTER TABLE "SubscriptionPlan" ADD COLUMN     "description" TEXT,
ADD COLUMN     "featured" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "highlights" TEXT[] DEFAULT ARRAY[]::TEXT[];

