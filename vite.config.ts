/// <reference types="vitest/config" />
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

/** Read the shared headers (the “/*” block) from public/_headers so `vite preview` behaves like production. */
function sharedHeaders(): Record<string, string> {
  const out: Record<string, string> = {};
  let inBlock = false;
  for (const line of readFileSync(new URL("./public/_headers", import.meta.url), "utf8").split("\n")) {
    if (/^\S/.test(line)) inBlock = line.trim() === "/*";
    else if (inBlock && line.includes(":")) {
      const i = line.indexOf(":");
      out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  return out;
}

export default defineConfig({
  base: "./",
  preview: { headers: sharedHeaders() },
  worker: { format: "es" },
  test: { include: ["tests/**/*.test.ts"] },
  plugins: [
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      injectRegister: false,
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,wasm,png,svg}"],
        globIgnores: ["og-image.png"],
        maximumFileSizeToCacheInBytes: 5_000_000,
        // Cloudflare redirects /index.html → / and /privacy.html → /privacy. Precache the final
        // URLs so the service worker never stores redirected responses (iOS Safari dislikes them).
        manifestTransforms: [
          async (entries) => ({
            manifest: entries.map((e) =>
              e.url === "index.html" ? { ...e, url: "./" } : e.url.endsWith(".html") ? { ...e, url: e.url.slice(0, -5) } : e,
            ),
            warnings: [],
          }),
        ],
      },
      devOptions: { enabled: true, type: "module" },
      manifest: {
        name: "MergeMyNotes – merge study backups",
        short_name: "MergeMyNotes",
        description: "Merge notes and highlights from several devices into one backup. Everything happens on your device.",
        start_url: "./",
        scope: "./",
        display: "standalone",
        background_color: "#f8fafc",
        theme_color: "#2563eb",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
        // Android: the app shows up in the share sheet for backup files
        share_target: {
          action: "./share-target",
          method: "POST",
          enctype: "multipart/form-data",
          params: { files: [{ name: "backups", accept: [".jwlibrary", "application/octet-stream", "application/zip"] }] },
        },
      },
    }),
  ],
});
