import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

/** A Prisma client on the e2e database (DATABASE_URL_TEST), for setting up and checking rows. */
export function testDb(): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL_TEST }),
  });
}
