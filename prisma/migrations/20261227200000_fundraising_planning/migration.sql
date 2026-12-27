ALTER TABLE "FundingOpportunity" ADD COLUMN "doItMyself" TEXT, ADD COLUMN "blockedBy" TEXT, ADD COLUMN "reviewOn" DATE;
ALTER TABLE "FundingDraft" ADD COLUMN "documentIds" UUID[] DEFAULT ARRAY[]::UUID[];
