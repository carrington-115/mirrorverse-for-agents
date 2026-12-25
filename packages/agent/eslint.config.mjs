import { nodeConfig } from "@mirrorverse/eslint-config/node";

export default [
  ...nodeConfig,
  {
    files: ["src/models/registry.ts"],
    rules: { "no-restricted-syntax": "off" },
  },
  { ignores: ["dist/**", "node_modules/**", ".turbo/**"] },
];
