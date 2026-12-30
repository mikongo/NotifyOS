-- The company mailbox: a copy of what arrived, sorted by priority, and the replies written here.
CREATE TYPE "EmailPriority" AS ENUM ('URGENT', 'NEEDS_REPLY', 'INFO', 'IGNORE', 'UNSORTED');
CREATE TYPE "EmailTopic" AS ENUM ('APPLICATION', 'LEAD', 'CLIENT', 'FINANCE', 'OTHER');
CREATE TYPE "EmailDraftStatus" AS ENUM ('DRAFT', 'SENDING', 'SENT', 'UNCERTAIN', 'DISCARDED');

CREATE TABLE "InboxEmail" (
    "id" UUID NOT NULL,
    "messageId" TEXT NOT NULL,
    "fromName" TEXT,
    "fromAddress" TEXT NOT NULL,
    "replyTo" TEXT NOT NULL,
    "to" TEXT NOT NULL DEFAULT '',
    "subject" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "files" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "priority" "EmailPriority" NOT NULL DEFAULT 'UNSORTED',
    "topic" "EmailTopic" NOT NULL DEFAULT 'OTHER',
    "summary" TEXT,
    "private" BOOLEAN NOT NULL DEFAULT false,
    "sortedAt" TIMESTAMP(3),
    "sortAttempts" INTEGER NOT NULL DEFAULT 0,
    "opportunityId" UUID,
    "leadId" UUID,
    "handledAt" TIMESTAMP(3),
    "handledById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InboxEmail_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "InboxEmail_messageId_key" ON "InboxEmail"("messageId");
CREATE INDEX "InboxEmail_handledAt_priority_receivedAt_idx" ON "InboxEmail"("handledAt", "priority", "receivedAt");
CREATE INDEX "InboxEmail_opportunityId_idx" ON "InboxEmail"("opportunityId");

CREATE TABLE "EmailDraft" (
    "id" UUID NOT NULL,
    "inReplyToId" UUID,
    "to" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "cc" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "subject" TEXT NOT NULL DEFAULT '',
    "body" TEXT NOT NULL DEFAULT '',
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "version" INTEGER NOT NULL DEFAULT 1,
    "byAgent" BOOLEAN NOT NULL DEFAULT false,
    "status" "EmailDraftStatus" NOT NULL DEFAULT 'DRAFT',
    "problem" TEXT,
    "createdById" UUID,
    "sentById" UUID,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailDraft_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EmailDraft_status_updatedAt_idx" ON "EmailDraft"("status", "updatedAt");
CREATE INDEX "EmailDraft_inReplyToId_idx" ON "EmailDraft"("inReplyToId");

ALTER TABLE "InboxEmail" ADD CONSTRAINT "InboxEmail_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "FundingOpportunity"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InboxEmail" ADD CONSTRAINT "InboxEmail_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InboxEmail" ADD CONSTRAINT "InboxEmail_handledById_fkey" FOREIGN KEY ("handledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EmailDraft" ADD CONSTRAINT "EmailDraft_inReplyToId_fkey" FOREIGN KEY ("inReplyToId") REFERENCES "InboxEmail"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EmailDraft" ADD CONSTRAINT "EmailDraft_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EmailDraft" ADD CONSTRAINT "EmailDraft_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "InboxEmail" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EmailDraft" ENABLE ROW LEVEL SECURITY;

-- Directors read the mailbox and approve replies. Nobody else until a Super Admin gives it to their role.
INSERT INTO "Permission" ("id", "key")
SELECT gen_random_uuid(), k FROM (VALUES ('email.read'), ('email.write'), ('email.send')) AS v(k)
WHERE EXISTS (SELECT 1 FROM "Role") ON CONFLICT DO NOTHING;
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id" FROM "Role" r, "Permission" p WHERE r."name" = 'FOUNDER_DIRECTOR' AND p."key" LIKE 'email.%'
ON CONFLICT DO NOTHING;
