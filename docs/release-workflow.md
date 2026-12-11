# Release workflow

## How to release

```bash
# 1. See what's recommended
npm run release:dry

# 2. Draft the CHANGELOG.md entry from commits since the last tag
npm run release-notes

# 3. Add "## [X.Y.Z] - YYYY-MM-DD" to CHANGELOG.md and commit it

# 4. Bump & tag (checks main branch, clean tree, tests, and the CHANGELOG entry)
npm version minor   # or patch / major

# 5. Push → CI publishes to npm and creates the GitHub release
git push --follow-tags
```

## How it works

| Step | What | Where |
|------|------|-------|
| Determine bump | Reads commits since the last `v*` tag: `feat:` → minor, `fix:` → patch, `!` or a `BREAKING CHANGE:` footer → major | `scripts/determine-version.js` |
| Draft notes | Markdown grouped by conventional-commit type | `scripts/release-notes.js` |
| Validate | Blocks unless on `main` with a clean tree, then runs `npm run verify` (checks, tests, packed-package smoke test) | `preversion` (`scripts/pre-version.js`) |
| Bump + tag | `npm version` updates `package.json` and creates the `vX.Y.Z` tag | Built-in |
| Changelog gate | Fails the bump if `CHANGELOG.md` has no section for the new version | `version` (`scripts/changelog-section.js`) |
| Publish | A pushed `v*.*.*` tag runs CI: tag/version match, `npm ci`, `npm run verify`, `npm publish --provenance` | `.github/workflows/publish.yml` |
| GitHub release | Created from the version's `CHANGELOG.md` section | `.github/workflows/publish.yml` |

Publishing is skipped when the version is already on npm, so re-running a release only creates the
missing GitHub release. Every push to `main` and every pull request runs the checks on Node 22 and 24
(`.github/workflows/ci.yml`).

Pi shows the new `CHANGELOG.md` section to users under "Extension Updates" after they update.

## npm trusted publishing

CI publishes without a stored npm token. On npmjs.com, open the package settings → **Trusted
publishing** → GitHub Actions, and enter owner `aholbreich`, repository `pi-quota`, workflow
`publish.yml`. The package has to exist on npm first, so the first version is published by hand.

## Commit conventions

| Prefix | Bump |
|--------|------|
| `feat:` | minor |
| `fix:` | patch |
| `feat!:`, `fix(scope)!:` or a `BREAKING CHANGE:` footer | major |
| anything else | none |
