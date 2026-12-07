import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig(async () => ({
  plugins: [react()],
  assetsInclude: ["**/*.lottie"],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom"],
          "vendor-framer": ["framer-motion"],
          "vendor-lucide": ["lucide-react"],
          "assistant": [
            "./src/components/AssistantWatchWidget.tsx",
            "./src/components/AssistantExpandedModal.tsx",
            "./src/hooks/useMilkyAssistant.ts",
            "./src/lib/assistantTools.ts",
          ],
        },
      },
    },
    // raise the warning threshold slightly — we now split chunks, but
    // lucide-react alone is ~400 kB; this avoids false-positive noise
    chunkSizeWarningLimit: 600,
  },
}));
