-- AlterTable
ALTER TABLE "Tournament" ADD COLUMN     "publicSignup" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "registrationClosesOn" TIMESTAMP(3);
