-- CreateTable
CREATE TABLE "VaultUnlockKey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "wrappedKey" TEXT NOT NULL,
    "iv" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VaultUnlockKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VaultUnlockKey_credentialId_key" ON "VaultUnlockKey"("credentialId");

-- CreateIndex
CREATE INDEX "VaultUnlockKey_userId_idx" ON "VaultUnlockKey"("userId");

-- AddForeignKey
ALTER TABLE "VaultUnlockKey" ADD CONSTRAINT "VaultUnlockKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaultUnlockKey" ADD CONSTRAINT "VaultUnlockKey_credentialId_fkey" FOREIGN KEY ("credentialId") REFERENCES "Authenticator"("credentialID") ON DELETE CASCADE ON UPDATE CASCADE;
