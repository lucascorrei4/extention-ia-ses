/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  images: {
    unoptimized: true,
  },
  // Ensure paths are relative for local file loading in extension
  assetPrefix: './',
};

module.exports = nextConfig;
