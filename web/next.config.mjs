// A static export with no image optimisation, fonts or other runtime services: web/build.mjs inlines the result into
// one index.html.
export default {
  output: "export",
  images: { unoptimized: true },
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  transpilePackages: ["@afterlight/core", "@afterlight/blast", "@afterlight/engine", "@afterlight/sdk"],
  typescript: { ignoreBuildErrors: true },
  env: { AFTERLIGHT_HOME: process.env.AFTERLIGHT_HOME ?? "null", AFTERLIGHT_SEAL_CODE: process.env.AFTERLIGHT_SEAL_CODE ?? "" },
};
