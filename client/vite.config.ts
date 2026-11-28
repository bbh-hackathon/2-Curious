import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/ws": {
        target: "ws://localhost:8080",
        ws: true,
      },
      "/api": {
        target: "http://localhost:8080",
      },
      "/healthz": {
        target: "http://localhost:8080",
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: true,
  },
});
