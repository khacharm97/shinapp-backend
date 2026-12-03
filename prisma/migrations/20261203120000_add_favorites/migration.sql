-- CreateTable
CREATE TABLE "FavoriteMaster" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "masterId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FavoriteMaster_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FavoriteTechnique" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "techniqueId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FavoriteTechnique_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FavoriteMaster_masterId_idx" ON "FavoriteMaster"("masterId");

-- CreateIndex
CREATE UNIQUE INDEX "FavoriteMaster_userId_masterId_key" ON "FavoriteMaster"("userId", "masterId");

-- CreateIndex
CREATE INDEX "FavoriteTechnique_techniqueId_idx" ON "FavoriteTechnique"("techniqueId");

-- CreateIndex
CREATE UNIQUE INDEX "FavoriteTechnique_userId_techniqueId_key" ON "FavoriteTechnique"("userId", "techniqueId");

-- AddForeignKey
ALTER TABLE "FavoriteMaster" ADD CONSTRAINT "FavoriteMaster_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FavoriteMaster" ADD CONSTRAINT "FavoriteMaster_masterId_fkey" FOREIGN KEY ("masterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FavoriteTechnique" ADD CONSTRAINT "FavoriteTechnique_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FavoriteTechnique" ADD CONSTRAINT "FavoriteTechnique_techniqueId_fkey" FOREIGN KEY ("techniqueId") REFERENCES "Technique"("id") ON DELETE CASCADE ON UPDATE CASCADE;
