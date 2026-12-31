import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  serverExternalPackages: ["@node-rs/argon2", "@prisma/client", "qrcode", "mammoth", "unpdf"],
  // Read from disk when a document is made, so the build has to be told to ship them.
  outputFileTracingIncludes: {
    "/email/**": ["./assets/letterhead-logo.jpeg"],
    "/api/v1/**": ["./assets/letterhead-logo.jpeg", "./node_modules/@fontsource/gelasio/files/gelasio-latin-{400,700}-normal.woff"],
  },
  /** Addresses this app never had. Only someone scanning for weak spots asks for them: see security-watch.ts. */
  async rewrites() {
    return [
      { source: "/:probe(\\.env.*|wp-.*|phpmyadmin.*|.*\\.php)", destination: "/api/v1/decoy" },
      { source: "/:folder(\\.git|\\.aws|\\.ssh|wp-admin|wp-content|wp-includes|phpmyadmin)/:rest*", destination: "/api/v1/decoy" },
    ];
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'" },
        { key: "Permissions-Policy", value: "camera=(), geolocation=()" },
        ...(process.env.NODE_ENV === "production" && process.env.AUTH_URL?.startsWith("https:")
          ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
      ],
    }, {
      // Set here because headers in this file replace any a route sets. Later entries win, so this must come last.
      // Sandboxed, so an uploaded file can never run in this site's origin.
      source: "/api/v1/documents/:id/download",
      headers: [{ key: "Content-Security-Policy", value: "sandbox; default-src 'none'; frame-ancestors 'none'" }],
    }, {
      // An image or PDF shown on screen, which this site's own pages may frame. No sandbox: it stops the browser's PDF
      // viewer. The route serves nothing that can run as this site.
      source: "/api/v1/documents/:id/preview",
      headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'self'" }, { key: "X-Frame-Options", value: "SAMEORIGIN" }],
    }];
  },
};

export default nextConfig;
