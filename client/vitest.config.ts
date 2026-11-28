import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

export default mergeConfig(
  viteConfig,
  defineConfig({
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
      name: "client",
      environment: "node",
      include: ["src/**/*.test.{ts,tsx}"],
      passWithNoTests: true,
    },
  }),
);
