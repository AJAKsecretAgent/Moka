import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The Luxor SDK opens its own HTTP/2 connections; keep it out of the bundle.
  serverExternalPackages: ["@luxorai/sandbox"],
  // lib/luxor.ts reads the sandbox scripts from disk and uploads them.
  outputFileTracingIncludes: {
    "/api/**": ["./luxor/*.mjs"],
  },
};

export default nextConfig;
