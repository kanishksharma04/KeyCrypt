-- Operators can disable an account from /admin: it can't sign in and its
-- sessions end. Null means active.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "disabledAt" TIMESTAMP(3);
