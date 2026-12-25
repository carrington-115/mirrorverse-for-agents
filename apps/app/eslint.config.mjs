import { nextConfig } from "@mirrorverse/eslint-config/next";

export default [
  ...nextConfig,
  {
    // Picker descriptions are keyed by model id and type-checked against the registry.
    files: ["src/features/chat/config.ts"],
    rules: { "no-restricted-syntax": "off" },
  },
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      ".turbo/**",
      "next-env.d.ts",
      "cypress/**",
      "cypress.config.ts",
    ],
  },
];
