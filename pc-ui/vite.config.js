import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "../pc-server/static",
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8000",
      "/thumbs": "http://127.0.0.1:8000",
      "/faces": "http://127.0.0.1:8000",
      "/movie_posters": "http://127.0.0.1:8000",
    },
  },
});