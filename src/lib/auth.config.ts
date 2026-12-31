import type { NextAuthConfig } from "next-auth";

/**
 * Edge-safe NextAuth config: no providers, no node builtins, no DB.
 * middleware.ts imports only this (docs/security.md S7, S11 — JWT verified
 * on the edge; the workspace is resolved server-side from ownership).
 */
export const authConfig = {
  pages: { signIn: "/signin" },
  session: { strategy: "jwt" },
  trustHost: true,
  callbacks: {
    jwt({ token, user }) {
      if (user?.id) token.sub = user.id;
      return token;
    },
    session({ session, token }) {
      if (token.sub && session.user) {
        session.user.id = token.sub;
      }
      return session;
    },
  },
  providers: [], // credentials provider lives in lib/auth.ts (node runtime)
} satisfies NextAuthConfig;
