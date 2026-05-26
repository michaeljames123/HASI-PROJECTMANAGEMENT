import type { NextConfig } from "next";
import path from "path";
import { fileURLToPath } from "url";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  reactCompiler: true,
  // Pin tracing root to this app so Next.js does not pick a parent lockfile.
  outputFileTracingRoot: projectRoot,
  // Do not set `turbopack.root` to this package directory: in Next 16 it makes
  // CSS `@import "tailwindcss"` resolve from the parent folder (where there is
  // no node_modules), which breaks the dev server and yields a blank page.
};

export default nextConfig;
