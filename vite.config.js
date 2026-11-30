import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // dev-режим: /api/* проксируется на PHP-бэкенд (server-php/),
    // запуск: php -S localhost:4000 server-php/dev-router.php
    proxy: {
      "/api": "http://localhost:4000",
    },
    host: "0.0.0.0",
    port: 3000,
    strictPort: true,
    hmr: {
      port: 3000,
    },
  },
});
