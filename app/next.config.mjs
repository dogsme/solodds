/** @type {import('next').NextConfig} */
const nextConfig = {
  // The pm-AMM SDK / Anchor / web3.js run server-side only (read-only client).
  // Keep them as external Node packages instead of bundling them for the server.
  serverExternalPackages: [
    "@pm-amm/sdk",
    "@anchor-lang/core",
    "@solana/web3.js",
    "@solana/spl-token",
  ],
};

export default nextConfig;
