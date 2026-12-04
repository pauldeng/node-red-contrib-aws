"use strict";
const js = require("@eslint/js");
const globals = require("globals");
module.exports = [
  { ignores: ["node_modules/", "test-results/", "coverage/", ".deferred/"] },
  js.configs.recommended,
  {
    files: ["**/*.js", "scripts/**/*.mjs"],
    languageOptions: {
      ecmaVersion: 2025,
      sourceType: "commonjs",
      globals: { ...globals.node, AsyncDisposableStack: "readonly" },
    },
    rules: { "prefer-const": "error", "no-var": "error", "no-unused-vars": ["error", { argsIgnorePattern: "^_" }] },
  },
  { files: ["scripts/**/*.mjs"], languageOptions: { sourceType: "module" } },
];
