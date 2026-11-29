import { defineConfig } from "rolldown";

export default defineConfig({
  input: "apps/api/src/main.ts",
  platform: "node",
  external: ["pg", "bcryptjs", "jsonwebtoken", /^node:/],
  output: {
    dir: "dist",
    format: "esm",
    entryFileNames: "main.js",
    sourcemap: true,
  },
});