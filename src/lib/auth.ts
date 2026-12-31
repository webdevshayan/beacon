import "server-only";
import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { authConfig } from "./auth.config";
import { verifyPassword } from "./password";
import { ensureDb, getDb } from "@/db";
import { users } from "@/db/schema";

/**
 * Full NextAuth v5 instance (node runtime): credentials provider with scrypt
 * verification, JWT session strategy (docs/architecture.md #1). Token payload
 * carries only sub: user.id — the workspace is resolved from ownership on
 * every request (docs/security.md S11).
 */
const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(200),
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      name: "credentials",
      credentials: { email: { label: "Email" }, password: { label: "Password", type: "password" } },
      async authorize(rawCredentials) {
        const parsed = credentialsSchema.safeParse(rawCredentials);
        if (!parsed.success) return null;
        await ensureDb();
        const db = getDb();
        const rows = await db
          .select()
          .from(users)
          .where(eq(users.email, parsed.data.email))
          .limit(1);
        const user = rows[0];
        if (!user) return null;
        if (!verifyPassword(parsed.data.password, user.passwordHash)) return null;
        return { id: user.id, email: user.email };
      },
    }),
  ],
});
