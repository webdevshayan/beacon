import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@react-pdf/renderer"],
  experimental: {
    serverActions: {
      // #45: pin the Server Action body limit explicitly at 1mb so Next
      // enforces it and rejects oversized action bodies with 413 ("Body
      // exceeded 1 MB limit") instead of surfacing an opaque failure.
      // Key verified against next 16.5.3: experimental.serverActions.bodySizeLimit
      bodySizeLimit: "1mb",
    },
  },
  async headers() {
    // Security headers (review fix 2026-12-31): previously the app shipped
    // none. CSP allows inline scripts/styles because Next hydrates via
    // inline bootstrap tags; frame-ancestors 'none' + XFO DENY forbid
    // clickjacking of the dashboard and public report surfaces.
    const securityHeaders = [
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
      {
        key: "Content-Security-Policy",
        value: [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob:",
          "font-src 'self'",
          "connect-src 'self'",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
          "frame-ancestors 'none'",
        ].join("; "),
      },
    ];
    return [
      { source: "/:path*", headers: securityHeaders },
    ];
  },
};

export default nextConfig;
