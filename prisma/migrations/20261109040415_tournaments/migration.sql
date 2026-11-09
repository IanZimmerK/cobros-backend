-- CreateEnum
CREATE TYPE "TournamentSport" AS ENUM ('PADEL', 'FUTBOL_5', 'FUTBOL_7', 'FUTBOL_8', 'FUTBOL_11', 'TENIS', 'BASQUET', 'VOLEY', 'OTRO');

-- CreateEnum
CREATE TYPE "TournamentFormat" AS ENUM ('LEAGUE', 'KNOCKOUT', 'GROUPS_KNOCKOUT');

-- CreateEnum
CREATE TYPE "TournamentFeeMode" AS ENUM ('PER_PLAYER', 'PER_TEAM');

-- CreateEnum
CREATE TYPE "TournamentStatus" AS ENUM ('REGISTRATION', 'IN_PROGRESS', 'FINISHED');

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "categoryConfirmedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Tournament" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sport" "TournamentSport" NOT NULL,
    "playersPerTeam" INTEGER NOT NULL,
    "maxSubstitutes" INTEGER NOT NULL DEFAULT 0,
    "format" "TournamentFormat" NOT NULL DEFAULT 'LEAGUE',
    "feeMode" "TournamentFeeMode" NOT NULL DEFAULT 'PER_TEAM',
    "feeCents" INTEGER NOT NULL DEFAULT 0,
    "maxTeams" INTEGER,
    "category" TEXT,
    "startsOn" TIMESTAMP(3),
    "endsOn" TIMESTAMP(3),
    "rules" TEXT,
    "prizes" JSONB NOT NULL DEFAULT '[]',
    "status" "TournamentStatus" NOT NULL DEFAULT 'REGISTRATION',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tournament_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentTeam" (
    "id" TEXT NOT NULL,
    "tournamentId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "captainPhone" TEXT,
    "paid" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TournamentTeam_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TournamentPlayer" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "dni" TEXT NOT NULL,
    "substitute" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "TournamentPlayer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Tournament_businessId_idx" ON "Tournament"("businessId");

-- CreateIndex
CREATE INDEX "TournamentTeam_tournamentId_idx" ON "TournamentTeam"("tournamentId");

-- CreateIndex
CREATE INDEX "TournamentPlayer_teamId_idx" ON "TournamentPlayer"("teamId");

-- AddForeignKey
ALTER TABLE "Tournament" ADD CONSTRAINT "Tournament_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentTeam" ADD CONSTRAINT "TournamentTeam_tournamentId_fkey" FOREIGN KEY ("tournamentId") REFERENCES "Tournament"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TournamentPlayer" ADD CONSTRAINT "TournamentPlayer_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "TournamentTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;
