import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingExcludes: { '/*': ['./.local/vsl400/**/*', './.local/text-to-sign/**/*'] },
  poweredByHeader: false,
  async headers() {
    return [{ source: '/(.*)', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'X-Frame-Options', value: 'DENY' },
    ] }, {
      source: '/',
      headers: [{ key: 'Permissions-Policy', value: 'microphone=(), camera=()' }],
    }, {
      source: '/companion',
      headers: [{ key: 'Permissions-Policy', value: 'microphone=(self), camera=()' }],
    }];
  },
};
export default config;
