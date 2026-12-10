/*
  Warnings:

  - A unique constraint covering the columns `[enrollmentId,billingPeriod]` on the table `Obligation` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "Obligation" ADD COLUMN     "billingPeriod" VARCHAR(7),
ADD COLUMN     "enrollmentId" TEXT;

-- CreateIndex
CREATE INDEX "Obligation_enrollmentId_billingPeriod_idx" ON "Obligation"("enrollmentId", "billingPeriod");

-- CreateIndex
CREATE UNIQUE INDEX "Obligation_enrollmentId_billingPeriod_key" ON "Obligation"("enrollmentId", "billingPeriod");

-- AddForeignKey
ALTER TABLE "Obligation" ADD CONSTRAINT "Obligation_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
