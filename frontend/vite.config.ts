import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Backend API target. Overridable for E2E (scripts/verify_e2e.mjs) and any
// preview deploy; defaults to the local uvicorn port used in .env.example.
const apiTarget = `http://127.0.0.1:${process.env.PARETO_API_PORT ?? "8000"}`;

const apiProxy = {
  "/api": {
    target: apiTarget,
    changeOrigin: true,
  },
  "/health": {
    target: apiTarget,
    changeOrigin: true,
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: apiProxy,
  },
  preview: {
    proxy: apiProxy,
  },
});