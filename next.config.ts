import type { NextConfig } from "next";
import { networkInterfaces } from "node:os";

const backendOrigin = (
  process.env.NEXT_PUBLIC_HOSPITAL_API_URL || "http://127.0.0.1:8000"
).replace(/\/$/, "");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  allowedDevOrigins: Object.values(networkInterfaces()).flatMap(interfaces =>
    (interfaces ?? [])
      .filter(({ family, internal, address }) =>
        family === "IPv4" && !internal && /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(address))
      .map(({ address }) => address)
  ),
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${backendOrigin}/api/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
          },
          {
            key: "Permissions-Policy",
            value: "geolocation=(self), camera=(), microphone=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
