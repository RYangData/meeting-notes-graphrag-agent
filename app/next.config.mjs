/** @type {import('next').NextConfig} */
const nextConfig = {
  // The index JSON is loaded server-side at runtime; keep it out of the client bundle.
  serverExternalPackages: [],
};

export default nextConfig;
