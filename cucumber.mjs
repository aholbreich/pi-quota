// Cucumber.js configuration for TypeScript + ESM
// Uses tsx for zero-config TypeScript transpilation
export default {
  import: ["tsx/esm", "features/step-definitions/**/*.ts"],
  format: ["progress-bar"],
  formatOptions: {
    snippetInterface: "async-await",
  },
  tags: "not @wip",
  publishQuiet: true,
};
