import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The floating "N" badge covers the send button on a phone.
  devIndicators: false,
  // Phone on the same Wi-Fi: open http://<mac-ip>:3000
  allowedDevOrigins: ['192.168.*.*', '10.*.*.*', '172.*.*.*', '*.local'],
};

export default nextConfig;
