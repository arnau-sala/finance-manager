CREATE TABLE "ShortcutsAccessToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "ShortcutsAccessToken_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ShortcutsIdempotencyKey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" VARCHAR(128) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "response" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShortcutsIdempotencyKey_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ShortcutsAccessToken_userId_key" ON "ShortcutsAccessToken"("userId");
CREATE UNIQUE INDEX "ShortcutsAccessToken_tokenHash_key" ON "ShortcutsAccessToken"("tokenHash");
CREATE INDEX "ShortcutsAccessToken_expiresAt_idx" ON "ShortcutsAccessToken"("expiresAt");
CREATE UNIQUE INDEX "ShortcutsIdempotencyKey_userId_key_key" ON "ShortcutsIdempotencyKey"("userId", "key");
CREATE INDEX "ShortcutsIdempotencyKey_userId_expiresAt_idx" ON "ShortcutsIdempotencyKey"("userId", "expiresAt");

ALTER TABLE "ShortcutsAccessToken"
ADD CONSTRAINT "ShortcutsAccessToken_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ShortcutsIdempotencyKey"
ADD CONSTRAINT "ShortcutsIdempotencyKey_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
