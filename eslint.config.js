// ESLint cherche des erreurs, pas un style : les règles de goût sont coupées, et tout signalement restant arrête le
// commit (lefthook.yml) et la CI (tests.yml).
import js from "@eslint/js";
import svelte from "eslint-plugin-svelte";
import globals from "globals";
import ts from "typescript-eslint";
import svelteConfig from "./svelte.config.js";

export default ts.config(
  { ignores: [".claude/", "dist/", "docs/", "plugins/", "server/", "src-tauri/", "playwright-report/", "test-results/"] },
  js.configs.recommended,
  ts.configs.recommended,
  svelte.configs.recommended,
  { languageOptions: { globals: { ...globals.browser, ...globals.node } } },
  {
    files: ["**/*.svelte", "**/*.svelte.ts"],
    languageOptions: { parserOptions: { parser: ts.parser, svelteConfig } },
  },
  {
    // TypeScript (npm run check) connaît déjà les noms qui n'existent pas, types compris.
    files: ["**/*.ts", "**/*.svelte"],
    rules: { "no-undef": "off" },
  },
  {
    // Dans les composants, $props() et $bindable() demandent « let ».
    files: ["**/*.{ts,js,mjs}"],
    rules: { "prefer-const": ["error", { destructuring: "all" }] },
  },
  {
    rules: {
      // Un nom qui commence par « _ » est inutilisé exprès.
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-unused-expressions": ["error", { allowShortCircuit: true, allowTernary: true }],
      // Écritures courantes dans Maku, sans danger.
      "@typescript-eslint/no-explicit-any": "off",
      "no-cond-assign": "off",
      "no-empty-pattern": "off",
      "no-useless-assignment": "off",
      "svelte/no-useless-mustaches": "off",
      "svelte/prefer-svelte-reactivity": "off",
      "svelte/prefer-writable-derived": "off",
      // Une clé en double (deux fois le même genre) ferait échouer l'affichage.
      "svelte/require-each-key": "off",
      // svelte-check vérifie déjà ces commentaires.
      "svelte/no-unused-svelte-ignore": "off",
    },
  },
);
