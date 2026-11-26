-- Shared vaults for families (docs/adr/0005-shared-vaults-and-emergency-access.md):
-- a vault key per shared vault, sealed for each member; items and names are ciphertext.

-- CreateEnum
CREATE TYPE "SharedVaultRole" AS ENUM ('OWNER', 'EDITOR', 'VIEWER');

-- CreateTable
CREATE TABLE "SharedVault" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "nameCiphertext" TEXT NOT NULL,
    "nameIv" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SharedVault_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SharedVaultMember" (
    "vaultId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "SharedVaultRole" NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "ephemeralPublicKey" TEXT NOT NULL,
    "wrappedKey" TEXT NOT NULL,
    "wrapIv" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SharedVaultMember_pkey" PRIMARY KEY ("vaultId","userId")
);

-- CreateTable
CREATE TABLE "SharedVaultItem" (
    "id" TEXT NOT NULL,
    "vaultId" TEXT NOT NULL,
    "type" "VaultItemType" NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SharedVaultItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SharedVault_ownerId_idx" ON "SharedVault"("ownerId");

-- CreateIndex
CREATE INDEX "SharedVaultMember_userId_idx" ON "SharedVaultMember"("userId");

-- CreateIndex
CREATE INDEX "SharedVaultItem_vaultId_idx" ON "SharedVaultItem"("vaultId");

-- AddForeignKey
ALTER TABLE "SharedVault" ADD CONSTRAINT "SharedVault_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SharedVaultMember" ADD CONSTRAINT "SharedVaultMember_vaultId_fkey" FOREIGN KEY ("vaultId") REFERENCES "SharedVault"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SharedVaultMember" ADD CONSTRAINT "SharedVaultMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SharedVaultItem" ADD CONSTRAINT "SharedVaultItem_vaultId_fkey" FOREIGN KEY ("vaultId") REFERENCES "SharedVault"("id") ON DELETE CASCADE ON UPDATE CASCADE;

