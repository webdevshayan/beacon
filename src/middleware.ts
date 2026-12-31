import NextAuth from "next-auth";
import { authConfig } from "@/lib/auth.config";

/**
 * Session gate (#7): /dashboard/* and /onboarding require a JWT session.
 * Convenience only — server actions re-check auth themselves (S7).
 */
const { auth } = NextAuth(authConfig);

export default auth((req) => {
  if (!req.auth) {
    const url = new URL("/signin", req.url);
    url.searchParams.set("next", req.nextUrl.pathname);
    return Response.redirect(url);
  }
});

export const config = {
  matcher: ["/dashboard/:path*", "/onboarding"],
};
