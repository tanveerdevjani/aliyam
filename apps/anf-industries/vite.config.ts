import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Served at https://<domain>/apps/anfindustries/ ; the API lives in apps/cloud-api/src/anf-industries.ts
export default defineConfig({
  base: "/apps/anfindustries/",
  plugins: [react()],
  server: {
    port: 5174,
    proxy: { "/apps/anfindustries/api": "http://localhost:4000" },
  },
});
