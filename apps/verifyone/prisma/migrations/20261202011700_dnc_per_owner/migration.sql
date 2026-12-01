-- CreateTable
CREATE TABLE "DncList" (
    "id" TEXT NOT NULL,
    "ownerKey" TEXT NOT NULL,
    "areaCode" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "fileDate" TIMESTAMP(3) NOT NULL,
    "expectedCount" INTEGER,
    "recordCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activatedAt" TIMESTAMP(3),
    "createdBy" TEXT,

    CONSTRAINT "DncList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DncNumber" (
    "listId" TEXT NOT NULL,
    "number" BIGINT NOT NULL,

    CONSTRAINT "DncNumber_pkey" PRIMARY KEY ("listId","number")
);

-- CreateIndex
CREATE INDEX "DncList_ownerKey_areaCode_status_idx" ON "DncList"("ownerKey", "areaCode", "status");

-- AddForeignKey
ALTER TABLE "DncNumber" ADD CONSTRAINT "DncNumber_listId_fkey" FOREIGN KEY ("listId") REFERENCES "DncList"("id") ON DELETE CASCADE ON UPDATE CASCADE;
