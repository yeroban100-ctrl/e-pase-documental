/** @type {import('next').NextConfig} */
const nextConfig = {
  typedRoutes: false,
  serverExternalPackages: ['@napi-rs/canvas', 'pdfjs-dist'],
  outputFileTracingIncludes: {
    '/api/cases/*/legal-documents': ['./assets/templates/*.docx'],
  },
};

export default nextConfig;
