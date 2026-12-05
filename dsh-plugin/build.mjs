import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import loadTailwindConfig from 'tailwindcss/loadConfig.js';

export const source = dirname(fileURLToPath(import.meta.url));
export const developmentBundle = join(source, '.dev', 'bundle');
const manifestPath = join(source, 'package.json');
export const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const root = join(source, '..');
const diagramScope = '.afw-ace-diagram';
const darkTheme = '[data-ds-dark-theme]';
const diagramSources = [
  'StateMachineDiagram.tsx', 'workflow/WorkflowGraphLegend.tsx', 'workflow/WorkflowScriptExecution.tsx',
  'ui/badge.tsx', 'ui/button.tsx', 'ui/dialog.tsx',
].map((file) => join(root, 'src', 'components', file).replaceAll('\\', '/'));
const avatarSources = ['components/AvatarPicker.tsx', 'components/SpriteAvatar.tsx', 'components/ui/avatar.tsx']
  .map((file) => join(source, '..', 'src', file).replaceAll('\\', '/'));
const hostEntries = [
  'onboarding.ts',
  'index.ts', 'management.ts', 'types.ts', 'role-categories.ts', 'native-agent.ts',
  'workflow-dsl.ts', 'workflow-engine.ts', 'workflow-host.ts', 'workflow-library.ts',
];

async function buildDiagramCss() {
  const config = loadTailwindConfig(join(root, 'tailwind.config.ts'));
  const { root: generated } = await postcss([tailwindcss({
    ...config,
    content: diagramSources,
    important: diagramScope,
    darkMode: ['selector', darkTheme],
    corePlugins: { preflight: false },
  })]).process('@tailwind base;\n@tailwind utilities;', { from: undefined });
  generated.walkRules((rule) => {
    if (rule.selector === '*, ::before, ::after') {
      rule.selectors = [diagramScope, `${diagramScope} :is(*, ::before, ::after)`];
      rule.append({ prop: 'border-style', value: 'solid' }, { prop: 'border-width', value: '0' });
    } else if (rule.selector === '::backdrop') {
      rule.selector = `${diagramScope} ::backdrop`;
    }
  });

  const sharedCss = postcss.parse(await readFile(join(root, 'src', 'styles', 'globals.css'), 'utf8'));
  for (const [original, scoped] of [[':root', diagramScope], ['.dark', `${darkTheme} ${diagramScope}`]]) {
    const variables = postcss.rule({ selector: scoped });
    sharedCss.walkRules(original, (rule) => {
      for (const declaration of rule.nodes) {
        if (declaration.type === 'decl' && declaration.prop.startsWith('--') && !declaration.prop.startsWith('--tour-')) {
          variables.append(declaration.clone());
        }
      }
    });
    generated.prepend(variables);
  }
  const font = await readFile(join(source, 'assets', 'material-symbols-outlined.woff2'), 'base64');
  generated.prepend(postcss.parse(`
@font-face {
  font-family: 'AceFlow Material Symbols';
  font-style: normal;
  font-weight: 400;
  font-display: block;
  src: url('data:font/woff2;base64,${font}') format('woff2');
}
${diagramScope} .material-symbols-outlined {
  font-family: 'AceFlow Material Symbols';
  font-feature-settings: 'liga';
  font-weight: normal;
  font-style: normal;
  line-height: 1;
  letter-spacing: normal;
  white-space: nowrap;
  text-transform: none;
  display: inline-block;
  width: 1em;
  height: 1em;
  vertical-align: middle;
  -webkit-font-smoothing: antialiased;
}`));
  return generated.toString();
}

async function writeChanged(path, text) {
  const existing = await readFile(path, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return;
    throw error;
  });
  if (existing === text) return;
  const temporary = `${path}.${randomUUID()}.next`;
  try {
    await writeFile(temporary, text);
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function buildBundle(destination, { minify = false } = {}) {
  await mkdir(destination, { recursive: true });
  const [host, client] = await Promise.all([
    build({
      absWorkingDir: source, entryPoints: hostEntries, outdir: destination, write: false,
      platform: 'node', target: 'node22', format: 'esm', bundle: false,
    }),
    build({
      absWorkingDir: source, entryPoints: ['client.tsx'], write: false,
      bundle: true, format: 'cjs', minify, jsx: 'automatic', charset: 'utf8',
      external: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime', '@deepseek-ai/dsh-client-ui-primitives'],
      loader: { '.png': 'dataurl', '.svg': 'dataurl', '.ico': 'dataurl', '.css': 'text' },
      plugins: [{
        name: 'aceflow-tailwind',
        setup(builder) {
          builder.onResolve({ filter: /^\.\/ace-diagram\.css$/ }, (args) => ({
            path: join(args.resolveDir, 'ace-diagram.css'), namespace: 'aceflow-diagram-css',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'aceflow-diagram-css' }, async () => ({
            contents: await buildDiagramCss(), loader: 'text',
            watchFiles: [...diagramSources, join(root, 'tailwind.config.ts'), join(root, 'src', 'styles', 'globals.css')],
          }));
          builder.onLoad({ filter: /management\.css$/ }, async ({ path }) => {
            const [result, avatars, atlas] = await Promise.all([
              postcss([tailwindcss({
                content: [join(source, '*.tsx').replaceAll('\\', '/')], prefix: 'af-',
                corePlugins: { preflight: false },
              })]).process(await readFile(path, 'utf8'), { from: path }),
              postcss([tailwindcss({
                content: avatarSources, important: '.af-avatar-scope',
                corePlugins: { preflight: false },
                theme: { extend: { colors: {
                  primary: 'rgb(from var(--af-avatar-primary) r g b / <alpha-value>)',
                  'primary-foreground': 'var(--af-avatar-on-primary)',
                  border: 'var(--af-line)', background: 'Canvas', muted: 'var(--af-hover)',
                  'muted-foreground': 'rgb(from var(--af-muted) r g b / <alpha-value>)',
                } } },
              })]).process('@tailwind utilities;', { from: undefined }),
              readFile(join(source, 'avatars', 'group1.webp'), 'base64'),
            ]);
            return {
              contents: `${result.css}\n${avatars.css}\n.af-avatar-scope { --af-avatar-atlas: url("data:image/webp;base64,${atlas}"); }`,
              loader: 'text',
            };
          });
        },
      }],
    }),
  ]);
  const clientText = `window.__ModuleLoader__.load({id:${JSON.stringify(manifest.name)},factory(require){\nconst module = { exports: {} };\n${client.outputFiles[0].text}\nreturn module.exports;\n}});\n`;
  await Promise.all([
    ...host.outputFiles.map(({ path, text }) => writeChanged(join(destination, basename(path)), text)),
    writeChanged(join(destination, 'client.js'), clientText),
  ]);
}

export async function buildDevelopmentBundle() {
  await buildBundle(developmentBundle);
  await mkdir(join(developmentBundle, 'icons'), { recursive: true });
  const brandIcons = ['openai', 'codex', 'anthropic', 'deepseek-harness'].map((icon) => `icons/${icon}.svg`);
  const assets = ['cordis.patch.yml', ...brandIcons];
  await Promise.all(assets.map(async (asset) =>
    writeChanged(join(developmentBundle, asset), await readFile(join(source, asset), 'utf8'))));
  const currentManifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  await writeChanged(join(developmentBundle, 'package.json'), JSON.stringify({
    name: currentManifest.name, version: currentManifest.version, type: currentManifest.type,
    exports: currentManifest.exports, dsh: currentManifest.dsh,
  }, null, 2) + '\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildDevelopmentBundle();
}
