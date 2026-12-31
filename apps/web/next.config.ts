import type { NextConfig } from "next";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const browserSource = path.resolve(root, "../../packages/mcf-browser/src");

const headers = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  // The Studio shows its preview in a frame of this site; nobody else may frame it.
  "X-Frame-Options": "SAMEORIGIN",
  // Next.js puts the data of a page into scripts inside it, and stored pages can't carry a nonce, so scripts in the page
  // stay allowed. Scripts of other sites, in attributes and from text are not. The development server needs eval.
  "Content-Security-Policy": [
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
    "script-src-attr 'none'",
    "worker-src 'self'",
  ].join("; "),
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Names the service worker's cache, see public/sw.js.
  env: {
    THEORIA_BUILD:
      process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ??
      Date.now().toString(36),
  },
  headers: async () => [
    {
      // The cover route sets its own, stricter policy.
      source: "/((?!api/packages/).*)",
      headers: Object.entries(headers).map(([key, value]) => ({ key, value })),
    },
  ],
  transpilePackages: [
    "@theoria/ai-provider",
    "@theoria/authoring",
    "@theoria/mcf-browser",
    "@theoria/local-store",
    "@theoria/package-model",
    "@theoria/platform-client",
    "@theoria/reader",
    "@theoria/ui",
    "mcf-npm",
  ],
  webpack(config, { webpack }) {
    const replacements = new Map([
      ["node:fs/promises", path.join(browserSource, "shims/fs-promises.ts")],
      ["node:path", path.join(browserSource, "shims/path.ts")],
      ["node:crypto", path.join(browserSource, "shims/crypto.ts")],
    ]);
    for (const [request, replacement] of replacements) {
      config.plugins.push(
        new webpack.NormalModuleReplacementPlugin(
          new RegExp(`^${request.replace("/", "\\/")}$`),
          replacement,
        ),
      );
    }
    config.plugins.push(
      new webpack.NormalModuleReplacementPlugin(
        /package-reader\.js$/,
        (resource: { context?: string; request: string }) => {
          if (resource.context?.includes("mcf-npm")) {
            resource.request = path.join(
              browserSource,
              "shims/package-reader.ts",
            );
          }
        },
      ),
    );
    return config;
  },
};

export default nextConfig;
