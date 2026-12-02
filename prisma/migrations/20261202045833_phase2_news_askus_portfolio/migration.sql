-- CreateEnum
CREATE TYPE "PortfolioCategory" AS ENUM ('CERTIFICATIONS', 'PROJECTS', 'COMPETITIONS', 'SKILLS', 'ACTIVITIES', 'ACHIEVEMENTS');

-- CreateTable
CREATE TABLE "career_news" (
    "id" TEXT NOT NULL,
    "heading" VARCHAR(140) NOT NULL,
    "description" TEXT NOT NULL,
    "link" TEXT NOT NULL,
    "imageUrl" TEXT NOT NULL,
    "postedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "career_news_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ask_us_questions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "emailSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ask_us_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "portfolio_items" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "category" "PortfolioCategory" NOT NULL,
    "title" VARCHAR(80) NOT NULL,
    "description" VARCHAR(240) NOT NULL DEFAULT '',
    "tags" TEXT[],
    "date" VARCHAR(7) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "portfolio_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_wish_lists" (
    "studentId" TEXT NOT NULL,
    "cardKeys" TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "student_wish_lists_pkey" PRIMARY KEY ("studentId")
);

-- CreateIndex
CREATE INDEX "career_news_postedAt_idx" ON "career_news"("postedAt");

-- CreateIndex
CREATE INDEX "ask_us_questions_userId_createdAt_idx" ON "ask_us_questions"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "portfolio_items_studentId_category_idx" ON "portfolio_items"("studentId", "category");

-- AddForeignKey
ALTER TABLE "career_news" ADD CONSTRAINT "career_news_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ask_us_questions" ADD CONSTRAINT "ask_us_questions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portfolio_items" ADD CONSTRAINT "portfolio_items_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_wish_lists" ADD CONSTRAINT "student_wish_lists_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;
