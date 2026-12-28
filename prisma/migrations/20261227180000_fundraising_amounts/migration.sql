ALTER TABLE "FundingOpportunity"
  ADD COLUMN "resultAt" TIMESTAMP(3),
  ADD COLUMN "currency" TEXT,
  ADD COLUMN "amountSought" DECIMAL(18,2),
  ADD COLUMN "amountAwarded" DECIMAL(18,2);
