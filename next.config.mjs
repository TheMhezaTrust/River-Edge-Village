/** @type {import('next').NextConfig} */
const nextConfig = {
  images: { unoptimized: true },
  // Allows a production build to run into a separate dir (e.g. NEXT_DIST_DIR=.next-prod)
  // so it never collides with a running `next dev` on the default .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // The Mheza assistant reads ai-context.txt at request time, and the Load design
  // button reads the traced layout plan from data/geo. Next's file tracer can't
  // detect a runtime fs.readFile, so both are named explicitly here — otherwise the
  // files are missing from the Vercel deployment.
  outputFileTracingIncludes: {
    "/api/chat": ["./ai-context.txt"],
    "/api/geo/load-design": ["./data/geo/river-edge-design-erven.geojson", "./data/geo/river-edge-design-features.geojson"],
  },
};

export default nextConfig;
