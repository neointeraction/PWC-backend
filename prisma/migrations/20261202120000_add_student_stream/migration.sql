-- AlterTable
ALTER TABLE "students" ADD COLUMN     "stream" TEXT,
ADD COLUMN     "subStream" TEXT;

-- AlterTable
ALTER TABLE "assessment_questions" ADD COLUMN     "streams" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "subStreams" TEXT[] DEFAULT ARRAY[]::TEXT[];
