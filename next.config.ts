import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Financial figures must not be cached between requests.
  reactStrictMode: true,
  experimental: {
    serverActions: {
      bodySizeLimit: "4mb", // upload signature assets
    },
  },
};

export default nextConfig;
