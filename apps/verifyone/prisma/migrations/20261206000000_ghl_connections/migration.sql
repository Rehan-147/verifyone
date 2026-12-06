-- GoHighLevel sub-account connections (webhook in, tag + note write-back out).
CREATE TABLE "GhlConnection" (
    "id" TEXT NOT NULL,
    "ownerKey" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "encryptedToken" TEXT NOT NULL,
    "tokenLast4" TEXT NOT NULL,
    "webhookSecretHash" TEXT NOT NULL,
    "lastEventAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GhlConnection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GhlConnection_ownerKey_locationId_key" ON "GhlConnection"("ownerKey", "locationId");
