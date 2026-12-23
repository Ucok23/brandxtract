import { bindings, defineConfig } from "cf/config";

export default defineConfig(({ mode }) => {
  const dev = mode === "development";
  return {
    worker: {
      name: "brandextract",
      compatibilityDate: "2026-12-08",
      compatibilityFlags: ["global_fetch_strictly_public"],
      entrypoint: "src/index.ts",
      domains: dev ? [] : ["brandextract.rekarta.com"],
      workersDev: false,
      previewUrls: true,
      assets: {
        runWorkerFirst: ["/__fetch", "/api/*"],
      },
      env: {
        ASSETS: bindings.assets(),
      },
    },
  };
});
