-- Signed shares: each user with sharing on gets an ECDSA P-256 signing key (the
-- private key encrypted with the vault key in the browser), and each new share
-- carries the owner's signature. Existing rows stay valid: null means "created
-- before signed shares".

-- AlterTable
ALTER TABLE "SharedItem" ADD COLUMN     "signature" TEXT;

-- AlterTable
ALTER TABLE "UserKeyPair" ADD COLUMN     "signingKeyIv" TEXT,
ADD COLUMN     "signingPublicKey" TEXT,
ADD COLUMN     "wrappedSigningKey" TEXT;
