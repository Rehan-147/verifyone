-- Paid-lookup guards: cap billable upstream lookups per customer and cache RND answers.
-- (Hand-written migration; prisma db push is not used in this repo.)

-- Organization.paidLookupCap: optional per-org override of the plan default cap.
ALTER TABLE "Organization" ADD COLUMN "paidLookupCap" INTEGER;

-- CreateTable
CREATE TABLE "LookupCache" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "ownerKey" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LookupCache_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LookupCache_kind_ownerKey_phone_key" ON "LookupCache"("kind", "ownerKey", "phone");

-- CreateTable
CREATE TABLE "PaidLookupUsage" (
    "id" TEXT NOT NULL,
    "ownerKey" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaidLookupUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaidLookupUsage_ownerKey_month_kind_key" ON "PaidLookupUsage"("ownerKey", "month", "kind");

-- CreateIndex
CREATE INDEX "PaidLookupUsage_ownerKey_month_idx" ON "PaidLookupUsage"("ownerKey", "month");
