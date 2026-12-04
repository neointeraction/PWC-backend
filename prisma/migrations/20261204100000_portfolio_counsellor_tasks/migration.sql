-- CreateEnum
CREATE TYPE "PortfolioItemSource" AS ENUM ('STUDENT', 'COUNSELLOR');

-- CreateEnum
CREATE TYPE "PortfolioStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'DISCONTINUED');

-- AlterTable
ALTER TABLE "portfolio_items" ADD COLUMN "source" "PortfolioItemSource" NOT NULL DEFAULT 'STUDENT',
ADD COLUMN "status" "PortfolioStatus",
ADD COLUMN "chartTaskId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "portfolio_items_studentId_chartTaskId_key" ON "portfolio_items"("studentId", "chartTaskId");
