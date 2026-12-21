import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Two build targets:
//  - web (default): served at https://<domain>/pos/ on the Oracle VM  -> base "/pos/", output dist/
//  - desktop (--mode desktop): loaded by the Tauri shell from disk      -> base "./",    output ../desktop-pos/web-dist/
export default defineConfig(({ mode }) => {
  const isDesktop = mode === "desktop";
  return {
    base: isDesktop ? "./" : "/pos/",
    build: {
      outDir: isDesktop ? "../desktop-pos/web-dist" : "dist",
      emptyOutDir: true,
    },
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        "/pos": {
          target: "http://localhost:4000",
          changeOrigin: true,
          bypass(req) {
            // Proxy only API/config calls; let Vite serve SPA routes like /pos/ajwaarestaurant/billing or /pos/superadmin
            if (req.url && !req.url.includes("/api/") && !req.url.endsWith("/config")) {
              return "/pos/index.html";
            }
            return undefined;
          },
        },
        "/api": {
          target: "http://localhost:4000",
          changeOrigin: true,
        },
      },
    },
  };
});
