// Layers, from the inside out: core (pure) <- providers <- runtime <- surfaces <- index (wiring).
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular', severity: 'error',
      from: { path: '^src/' }, to: { path: '^src/', circular: true },
    },
    {
      name: 'no-orphans', severity: 'error',
      comment: 'Every module is reachable from the extension entry.',
      from: { orphan: true, pathNot: '^src/index\\.ts$' }, to: {},
    },
    {
      name: 'core-is-pure', severity: 'error',
      comment: 'Quota rules and formatting run without Pi, Node, files or network. Type-only imports count too.',
      from: { path: '^src/core/' }, to: { pathNot: '^src/core/' },
    },
    {
      name: 'providers-know-no-consumers', severity: 'error',
      from: { path: '^src/providers/' }, to: { path: '^src/(runtime|surfaces|index)' },
    },
    {
      name: 'registry-is-the-only-way-in', severity: 'error',
      comment: 'Footer, /quota, quota status and the cache read providers from the registry, never by module.',
      from: { pathNot: '^src/providers/' }, to: { path: '^src/providers/', pathNot: '^src/providers/index\\.ts$' },
    },
    {
      name: 'runtime-knows-no-surfaces', severity: 'error',
      from: { path: '^src/runtime/' }, to: { path: '^src/(surfaces|index)' },
    },
    {
      name: 'entry-is-imported-by-nobody', severity: 'error',
      comment: 'index.ts only wires; nothing may depend on it.',
      from: { path: '^src/' }, to: { path: '^src/index\\.ts$' },
    },
    {
      name: 'commands-and-tools-stand-alone', severity: 'error',
      comment: 'Shared wording belongs in core/format.ts, not in another surface.',
      from: { path: '^src/surfaces/(overview|status-tool)\\.ts$' }, to: { path: '^src/surfaces/' },
    },
    {
      name: 'credentials-only-through-the-helper', severity: 'error',
      comment: 'Only the credential helper and the shared cache touch files.',
      from: { path: '^src/', pathNot: '^src/(providers/shared/credentials|runtime/disk-cache)\\.ts$' },
      to: { path: '^(node:)?fs(/promises)?$' },
    },
    {
      name: 'raw-http-only-for-the-local-probe', severity: 'error',
      comment: 'Provider requests use fetch through providers/shared/http.ts; only the loopback probe uses node:http.',
      from: { path: '^src/', pathNot: '^src/runtime/local-probe\\.ts$' },
      to: { path: '^(node:)?(http|https|net)$' },
    },
    {
      name: 'no-child-processes', severity: 'error',
      from: { path: '^src/' }, to: { path: '^(node:)?child_process$' },
    },
    {
      name: 'no-unresolved-imports', severity: 'error',
      from: { path: '^src/' }, to: { couldNotResolve: true },
    },
  ],
  options: {
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    doNotFollow: { path: 'node_modules' },
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['types', 'import', 'node', 'default'] },
  },
};
