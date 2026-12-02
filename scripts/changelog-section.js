#!/usr/bin/env node
/**
 * Print the CHANGELOG.md section for the package version, or fail if it is missing.
 *
 * Pi shows this section to users after they update the package, and the release
 * workflow uses it as the GitHub release notes, so every version needs one.
 *
 * Usage:
 *   node scripts/changelog-section.js            # section for package.json version
 *   node scripts/changelog-section.js 0.2.0      # section for another version
 */

import { readFileSync } from "node:fs";

const version = process.argv[2] ?? JSON.parse(readFileSync("package.json", "utf-8")).version;
const lines = readFileSync("CHANGELOG.md", "utf-8").split("\n");
const heading = (line) => /^## \[?\d+\.\d+\.\d+/.test(line);
const start = lines.findIndex((line) => heading(line) && line.match(/^## \[?([^\]\s]+)/)[1] === version);

if (start === -1) {
  console.error(`\n  ✗ CHANGELOG.md has no "## [${version}]" section. Add one before releasing.\n`);
  process.exit(1);
}

const end = lines.findIndex((line, i) => i > start && heading(line));
const body = lines.slice(start + 1, end === -1 ? undefined : end).join("\n").trim();
if (!body) {
  console.error(`\n  ✗ The CHANGELOG.md section for ${version} is empty.\n`);
  process.exit(1);
}
process.stdout.write(body + "\n");
