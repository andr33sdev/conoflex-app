import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Identificador único de cada build. Se inyecta en la app (__BUILD_ID__) y se escribe en
// dist/version.json; la app compara ambos para saber cuándo hay una versión nueva y recargar sola.
const BUILD_ID = String(Date.now());

export default defineConfig({
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "conoflex-version-json",
      closeBundle() {
        try {
          writeFileSync(fileURLToPath(new URL("./dist/version.json", import.meta.url)), JSON.stringify({ build: BUILD_ID }));
        } catch (e) {
          console.warn("[version-json] no se pudo escribir version.json:", e.message);
        }
      },
    },
  ],
  server: {
    proxy: {
      "/api": {
        target: "http://66.97.34.163:3001",
        changeOrigin: true,
        secure: false,
      },
      "/auth": {
        target: "http://66.97.34.163:3001",
        changeOrigin: true,
        secure: false,
      },
      "/imagenes": {
        target: "http://66.97.34.163:3001",
        changeOrigin: true,
        secure: false,
      },
    },
  },
});
