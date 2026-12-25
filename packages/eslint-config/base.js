import js from "@eslint/js";
import tseslint from "typescript-eslint";
import unicorn from "eslint-plugin-unicorn";
import unusedImports from "eslint-plugin-unused-imports";

const MODEL_ID_PATTERN = "/\\b(claude-(opus|sonnet|haiku|fable|\\d)|gpt-\\d)/";
const MODEL_ID_MESSAGE =
  "Don't hardcode model ids. Read them from the registry (packages/agent/src/models/registry.ts).";

/** @type {import("eslint").Linter.Config[]} */
export const baseConfig = [
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: {
      unicorn,
      "unused-imports": unusedImports,
    },
    rules: {
      "unicorn/filename-case": [
        "error",
        {
          case: "kebabCase",
          ignore: [/^\[.*\]\.tsx?$/, /^README\.md$/, /^CHANGELOG\.md$/, /^CLAUDE\.md$/],
        },
      ],

      // Unused-imports plugin: auto-fixable on --fix. Single source of truth
      // for unused imports/vars (the base TS rule is off everywhere).
      "@typescript-eslint/no-unused-vars": "off",
      "unused-imports/no-unused-imports": "error",
      "unused-imports/no-unused-vars": [
        "error",
        {
          vars: "all",
          varsIgnorePattern: "^_",
          args: "after-used",
          argsIgnorePattern: "^_",
        },
      ],

      // Off — existing app code uses `any` extensively; tighten in a later sweep.
      "@typescript-eslint/no-explicit-any": "off",

      // Model ids live only in the registry, so pickers, plan checks and
      // pricing can't drift apart.
      "no-restricted-syntax": [
        "error",
        { selector: `Literal[value=${MODEL_ID_PATTERN}]`, message: MODEL_ID_MESSAGE },
        { selector: `TemplateElement[value.raw=${MODEL_ID_PATTERN}]`, message: MODEL_ID_MESSAGE },
      ],
    },
  },
  {
    // Tests may name specific models.
    files: ["**/*.test.{ts,tsx}"],
    rules: { "no-restricted-syntax": "off" },
  },
  {
    ignores: [
      "**/node_modules/**",
      "**/.next/**",
      "**/.turbo/**",
      "**/dist/**",
      "**/build/**",
      "**/coverage/**",
      "**/*.config.{js,mjs,cjs,ts}",
      "**/next-env.d.ts",
    ],
  },
];

export default baseConfig;
