-- Sekani's messages to one person, and how each person asked to be addressed.
CREATE TYPE "AddressAs" AS ENUM ('SIR', 'MISS', 'NAME');
CREATE TYPE "SekaniMessageKind" AS ENUM ('START_OF_DAY', 'DUE_SOON', 'END_OF_DAY', 'NUDGE');

ALTER TABLE "User" ADD COLUMN "addressAs" "AddressAs";

CREATE TABLE "SekaniMessage" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "kind" "SekaniMessageKind" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "sentById" UUID,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SekaniMessage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SekaniMessage_dedupeKey_key" ON "SekaniMessage"("dedupeKey");
CREATE INDEX "SekaniMessage_userId_createdAt_idx" ON "SekaniMessage"("userId", "createdAt");

ALTER TABLE "SekaniMessage" ADD CONSTRAINT "SekaniMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SekaniMessage" ADD CONSTRAINT "SekaniMessage_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SekaniMessage" ENABLE ROW LEVEL SECURITY;
