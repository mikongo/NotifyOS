-- What AI use costs outside agent runs: reading aloud, writing down speech, and preparing text for search.
CREATE TABLE "AiSpend" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "costUsd" DECIMAL(14,8) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiSpend_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AiSpend_createdAt_idx" ON "AiSpend"("createdAt");
ALTER TABLE "AiSpend" ENABLE ROW LEVEL SECURITY;

-- The audit log can only grow. The one change allowed is the database itself clearing the name of a user who was deleted.
CREATE FUNCTION notify_protect_audit_log() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."actorId" IS NULL AND OLD."actorId" IS NOT NULL
      AND (to_jsonb(NEW) - 'actorId') = (to_jsonb(OLD) - 'actorId')
      AND NOT EXISTS (SELECT 1 FROM "User" WHERE "id" = OLD."actorId") THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'The audit log cannot be changed or deleted.' USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AuditLog_protect" BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION notify_protect_audit_log();
CREATE TRIGGER "AuditLog_protect_all" BEFORE TRUNCATE ON "AuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION notify_protect_audit_log();

-- Attacks noticed, counted by kind, address and hour. No passwords, emails or addresses of pages are kept.
CREATE TABLE "SecurityEvent" (
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "firstAt" TIMESTAMP(3) NOT NULL,
    "lastAt" TIMESTAMP(3) NOT NULL,
    "alertedAt" TIMESTAMP(3),

    CONSTRAINT "SecurityEvent_pkey" PRIMARY KEY ("key")
);
CREATE INDEX "SecurityEvent_lastAt_idx" ON "SecurityEvent"("lastAt");
CREATE INDEX "SecurityEvent_alertedAt_idx" ON "SecurityEvent"("alertedAt");
ALTER TABLE "SecurityEvent" ENABLE ROW LEVEL SECURITY;

CREATE TABLE "BlockedAddress" (
    "ip" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "until" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BlockedAddress_pkey" PRIMARY KEY ("ip")
);
CREATE INDEX "BlockedAddress_until_idx" ON "BlockedAddress"("until");
ALTER TABLE "BlockedAddress" ENABLE ROW LEVEL SECURITY;
