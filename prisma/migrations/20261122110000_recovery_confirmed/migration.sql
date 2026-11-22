-- AlterTable
ALTER TABLE "VaultMeta" ADD COLUMN     "recoveryConfirmedAt" TIMESTAMP(3);

-- Recovery keys created before this column existed were confirmed when they were
-- made: the recovery kit screen required "I have saved my recovery key" first.
UPDATE "VaultMeta" SET "recoveryConfirmedAt" = "recoveryCreatedAt"
WHERE "recoveryCreatedAt" IS NOT NULL;
