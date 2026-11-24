-- Vault manifest (docs/adr/0003-vault-integrity.md): the browser stores an
-- encrypted list of every item's ciphertext hash and metadata, and the folder
-- ids, to detect withheld, rolled-back or changed items. Existing vaults get
-- one on their next load (trust on first use).

-- AlterTable
ALTER TABLE "VaultMeta" ADD COLUMN     "manifestCiphertext" TEXT,
ADD COLUMN     "manifestCounter" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "manifestIv" TEXT;
