-- CreateEnum
CREATE TYPE "FundingKind" AS ENUM ('GRANT', 'INVESTMENT', 'COMPETITION', 'SPEAKING', 'RESEARCH', 'EVENT');

-- CreateEnum
CREATE TYPE "FundingStatus" AS ENUM ('NEW', 'PURSUING', 'PREPARING', 'IN_REVIEW', 'WAITING_APPROVAL', 'APPROVED', 'SUBMITTED', 'WON', 'NOT_SELECTED', 'PASSED');

-- CreateEnum
CREATE TYPE "FundingEligibility" AS ENUM ('ELIGIBLE', 'NOT_ELIGIBLE', 'UNCLEAR');

-- CreateEnum
CREATE TYPE "FundingReadiness" AS ENUM ('STRONG', 'POSSIBLE', 'NOT_YET');

-- CreateEnum
CREATE TYPE "FundingVerdict" AS ENUM ('READY', 'SMALL_CHANGES', 'NOT_READY');

-- CreateTable
CREATE TABLE "FundingOpportunity" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "FundingKind" NOT NULL,
    "organiser" TEXT NOT NULL,
    "officialLink" TEXT NOT NULL,
    "region" TEXT,
    "place" TEXT,
    "deadline" TIMESTAMP(3),
    "deadlineCheckedOn" DATE,
    "benefits" TEXT,
    "cost" TEXT,
    "matches" TEXT,
    "eligibility" "FundingEligibility" NOT NULL DEFAULT 'UNCLEAR',
    "alignmentScore" INTEGER,
    "readiness" "FundingReadiness",
    "breakdown" TEXT,
    "formula" TEXT,
    "estimatedHours" INTEGER,
    "hoursPerWeek" INTEGER,
    "internalDeadline" DATE,
    "startBy" DATE,
    "status" "FundingStatus" NOT NULL DEFAULT 'NEW',
    "ownerId" UUID,
    "transferToId" UUID,
    "submissionProof" TEXT,
    "submittedAt" TIMESTAMP(3),
    "resultNote" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FundingOpportunity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FundingDraft" (
    "id" UUID NOT NULL,
    "opportunityId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "review" TEXT,
    "verdict" "FundingVerdict",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FundingDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FundingOpportunity_status_deadline_idx" ON "FundingOpportunity"("status", "deadline");

-- CreateIndex
CREATE UNIQUE INDEX "FundingDraft_opportunityId_version_key" ON "FundingDraft"("opportunityId", "version");

-- AddForeignKey
ALTER TABLE "FundingOpportunity" ADD CONSTRAINT "FundingOpportunity_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FundingDraft" ADD CONSTRAINT "FundingDraft_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "FundingOpportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "FundingOpportunity" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FundingDraft" ENABLE ROW LEVEL SECURITY;

-- Live databases already have their roles; a fresh one gets all of this from the seed, which skips what exists.
INSERT INTO "Permission" ("id", "key")
SELECT gen_random_uuid(), k FROM (VALUES ('fundraising.read'), ('fundraising.write'), ('fundraising.approve')) AS v(k)
WHERE EXISTS (SELECT 1 FROM "Role") ON CONFLICT DO NOTHING;
INSERT INTO "Role" ("id", "name")
SELECT gen_random_uuid(), 'FUNDRAISING' WHERE EXISTS (SELECT 1 FROM "Role") ON CONFLICT DO NOTHING;
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id" FROM "Role" r, "Permission" p WHERE
  (r."name" = 'FUNDRAISING' AND p."key" IN ('fundraising.read', 'fundraising.write', 'fundraising.approve', 'documents.read', 'tasks.read', 'tasks.write', 'agents.use', 'approvals.decide'))
  OR (r."name" = 'FOUNDER_DIRECTOR' AND p."key" LIKE 'fundraising.%')
  OR (r."name" = 'BUSINESS_DEVELOPMENT' AND p."key" IN ('fundraising.read', 'fundraising.write'))
ON CONFLICT DO NOTHING;
