-- CreateEnum
CREATE TYPE "StageKind" AS ENUM ('STANDARD', 'COMPANY_CHECK', 'DEPOSIT_PAID', 'FULLY_PAID');

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "confidential" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Playbook" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "depositPercent" INTEGER NOT NULL DEFAULT 100,
    "companyCheckAbove" DECIMAL(18,2),
    "searchFee" DECIMAL(18,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Playbook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlaybookStage" (
    "id" UUID NOT NULL,
    "playbookId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "StageKind" NOT NULL DEFAULT 'STANDARD',
    "fromClient" TEXT[],
    "weSend" TEXT[],
    "doneWhen" TEXT NOT NULL,
    "needsFile" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "PlaybookStage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DealPlaybook" (
    "id" UUID NOT NULL,
    "opportunityId" UUID NOT NULL,
    "playbookId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "depositPercent" INTEGER NOT NULL,
    "companyCheckAbove" DECIMAL(18,2),
    "searchFee" DECIMAL(18,2),
    "startedById" UUID NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DealPlaybook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DealStage" (
    "id" UUID NOT NULL,
    "dealPlaybookId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "StageKind" NOT NULL,
    "fromClient" TEXT[],
    "weSend" TEXT[],
    "doneWhen" TEXT NOT NULL,
    "needsFile" BOOLEAN NOT NULL,
    "note" TEXT,
    "reference" TEXT,
    "feeReference" TEXT,
    "completedAt" TIMESTAMP(3),
    "completedById" UUID,

    CONSTRAINT "DealStage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DealStageFile" (
    "stageId" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DealStageFile_pkey" PRIMARY KEY ("stageId","documentId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Playbook_name_key" ON "Playbook"("name");

-- CreateIndex
CREATE INDEX "PlaybookStage_playbookId_idx" ON "PlaybookStage"("playbookId");

-- CreateIndex
CREATE UNIQUE INDEX "DealPlaybook_opportunityId_key" ON "DealPlaybook"("opportunityId");

-- CreateIndex
CREATE INDEX "DealStage_dealPlaybookId_idx" ON "DealStage"("dealPlaybookId");

-- AddForeignKey
ALTER TABLE "PlaybookStage" ADD CONSTRAINT "PlaybookStage_playbookId_fkey" FOREIGN KEY ("playbookId") REFERENCES "Playbook"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealPlaybook" ADD CONSTRAINT "DealPlaybook_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealPlaybook" ADD CONSTRAINT "DealPlaybook_playbookId_fkey" FOREIGN KEY ("playbookId") REFERENCES "Playbook"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealPlaybook" ADD CONSTRAINT "DealPlaybook_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealStage" ADD CONSTRAINT "DealStage_dealPlaybookId_fkey" FOREIGN KEY ("dealPlaybookId") REFERENCES "DealPlaybook"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealStage" ADD CONSTRAINT "DealStage_completedById_fkey" FOREIGN KEY ("completedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealStageFile" ADD CONSTRAINT "DealStageFile_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "DealStage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DealStageFile" ADD CONSTRAINT "DealStageFile_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Playbook" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PlaybookStage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DealPlaybook" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DealStage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DealStageFile" ENABLE ROW LEVEL SECURITY;
