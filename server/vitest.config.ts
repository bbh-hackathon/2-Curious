import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@curious-minds/shared/protocol": fileURLToPath(
        new URL("../shared/src/protocol.ts", import.meta.url),
      ),
      "@curious-minds/shared": fileURLToPath(
        new URL("../shared/src/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    name: "server",
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
