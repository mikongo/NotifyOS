-- Sekani's memory: one row per finished conversation turn, readable only by the person who had it.
CREATE TABLE "AgentMemory" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "agentKey" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "embedding" DOUBLE PRECISION[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentMemory_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AgentMemory_runId_key" ON "AgentMemory"("runId");
CREATE INDEX "AgentMemory_userId_createdAt_idx" ON "AgentMemory"("userId", "createdAt");

ALTER TABLE "AgentMemory" ADD CONSTRAINT "AgentMemory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentMemory" ADD CONSTRAINT "AgentMemory_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AgentMemory" ENABLE ROW LEVEL SECURITY;

-- Where pgvector can be installed (Supabase can), add a vector copy of the embedding and an HNSW index, so recall is
-- an index search in the database. Prisma never reads this column. Elsewhere, such as the local test database,
-- nothing here runs and the application calculates similarity itself.
DO $$
DECLARE vector_schema text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
      IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions') THEN
        CREATE EXTENSION vector WITH SCHEMA extensions;
      ELSE
        CREATE EXTENSION vector;
      END IF;
    END IF;
    SELECT n.nspname INTO vector_schema FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'vector';
    EXECUTE format(
      'ALTER TABLE "AgentMemory" ADD COLUMN "embeddingVector" %1$I.vector(1536) GENERATED ALWAYS AS (CASE WHEN array_length("embedding", 1) = 1536 THEN "embedding"::%1$I.vector(1536) END) STORED',
      vector_schema);
    EXECUTE format('CREATE INDEX "AgentMemory_embeddingVector_idx" ON "AgentMemory" USING hnsw ("embeddingVector" %I.vector_cosine_ops)', vector_schema);
  END IF;
END $$;
