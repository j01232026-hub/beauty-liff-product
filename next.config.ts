import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  async redirects() {
    return [
      {
        source: "/wallet",
        destination: "/me?tab=wallet",
        permanent: false,
      },
    ];
  },
  experimental: {
    cssChunking: "graph",
    // 作品上傳經 server action 傳遞，前端已壓縮至單張 2MB 以內，預留 multipart 額外開銷
    serverActions: {
      bodySizeLimit: "4mb",
    },
  },
};

export default nextConfig;
