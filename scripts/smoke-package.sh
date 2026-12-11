#!/usr/bin/env bash
# Exercise the npm artifact outside the checkout, not the development source tree.
set -euo pipefail
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
archive=$(npm pack --silent --pack-destination "$work")
# Match the peer versions exercised by this checkout's locked test suite.
peer_specs=$(node --input-type=commonjs -e 'for (const name of Object.keys(require("./package.json").peerDependencies)) console.log(name + "@" + require("./package-lock.json").packages["node_modules/" + name].version)')
peers=()
while IFS= read -r spec; do peers+=("$spec"); done <<< "$peer_specs"
cd "$work"
printf '{"name":"pi-quota-smoke","private":true,"type":"module"}\n' > package.json
npm install --no-audit --no-fund --ignore-scripts "./$archive" "${peers[@]}"
PI_CODING_AGENT_DIR="$work/agent" node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { DefaultResourceLoader } from '@earendil-works/pi-coding-agent';
const loader = new DefaultResourceLoader({
  cwd: process.cwd(), agentDir: process.env.PI_CODING_AGENT_DIR,
  additionalExtensionPaths: [resolve('node_modules/@aholbreich/pi-quota')],
  noContextFiles: true, noSkills: true, noThemes: true, noPromptTemplates: true,
});
await loader.reload();
const { extensions, errors } = loader.getExtensions();
assert.deepEqual(errors, []);
assert.ok(extensions.some(extension => extension.commands.has('quota')), 'Expected the packed extension to register /quota');
assert.ok(extensions.some(extension => extension.tools.has('quota_status')), 'Expected the packed extension to register quota_status');
console.log('Packed extension registered /quota and quota_status');
JS
