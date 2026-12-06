import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import loadTailwindConfig from 'tailwindcss/loadConfig.js';

export const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const developmentBundle = join(pluginRoot, '.dev', 'bundle');
const manifestPath = join(pluginRoot, 'package.json');
export const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const root = join(pluginRoot, '..');
const diagramScope = '.afw-ace-diagram';
const darkTheme = '[data-ds-dark-theme]';
const diagramSources = [
  'StateMachineDiagram.tsx', 'workflow/WorkflowGraphLegend.tsx', 'workflow/WorkflowScriptExecution.tsx',
  'ui/badge.tsx', 'ui/button.tsx', 'ui/dialog.tsx',
].map((file) => join(root, 'src', 'components', file).replaceAll('\\', '/'));
const avatarSources = ['components/AvatarPicker.tsx', 'components/SpriteAvatar.tsx', 'components/ui/avatar.tsx']
  .map((file) => join(root, 'src', file).replaceAll('\\', '/'));
export const modelPickerSources = [
  'AiModelSelectorField.tsx', 'ai-elements/model-selector.tsx', 'ui/command.tsx', 'ui/effort-slider.tsx',
].map((file) => join(root, 'src', 'components', file).replaceAll('\\', '/'));

async function buildModelPickerCss(path) {
  const scope = '.af-composer-model-popup';
  const { root: generated } = await postcss([tailwindcss({
    content: [...modelPickerSources, join(dirname(path), '*.tsx').replaceAll('\\', '/')],
    important: scope,
    corePlugins: { preflight: false },
    theme: { extend: { colors: {
      accent: 'var(--dsw-alias-interactive-bg-hover)',
      'accent-foreground': 'var(--dsw-alias-label-primary)',
      border: 'var(--dsw-alias-border-l2)',
      card: 'var(--dsw-alias-bg-layer-2)',
      foreground: 'rgb(from var(--dsw-alias-label-primary) r g b / <alpha-value>)',
      muted: 'var(--dsw-alias-bg-layer-1)',
      'muted-foreground': 'var(--dsw-alias-label-secondary)',
      popover: 'var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-2))',
      'popover-foreground': 'var(--dsw-alias-label-primary)',
      primary: 'rgb(from var(--dsw-alias-brand-primary) r g b / <alpha-value>)',
    } } },
  })]).process(await readFile(path, 'utf8'), { from: path });
  scopeTailwindDefaults(generated, scope);
  return generated.toString();
}

function scopeTailwindDefaults(generated, scope) {
  generated.walkRules((rule) => {
    if (rule.selector === '*, ::before, ::after') {
      rule.selectors = [scope, `${scope} :is(*, ::before, ::after)`];
      rule.append({ prop: 'border-style', value: 'solid' }, { prop: 'border-width', value: '0' });
    } else if (rule.selector === '::backdrop') {
      rule.selector = `${scope} ::backdrop`;
    }
  });
}

async function buildDiagramCss() {
  const config = loadTailwindConfig(join(root, 'tailwind.config.ts'));
  const { root: generated } = await postcss([tailwindcss({
    ...config,
    content: diagramSources,
    important: diagramScope,
    darkMode: ['selector', darkTheme],
    corePlugins: { preflight: false },
  })]).process('@tailwind base;\n@tailwind utilities;', { from: undefined });
  scopeTailwindDefaults(generated, diagramScope);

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
  const font = await readFile(join(pluginRoot, 'assets', 'material-symbols-outlined.woff2'), 'base64');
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
  await mkdir(dirname(path), { recursive: true });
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
      absWorkingDir: pluginRoot, entryPoints: ['src/index.ts', 'src/host/**/*.ts', 'src/shared/**/*.ts'],
      outbase: 'src', outdir: destination, write: false,
      platform: 'node', target: 'node22', format: 'esm', bundle: false,
    }),
    build({
      absWorkingDir: pluginRoot, entryPoints: ['src/client/index.tsx'], write: false,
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
          builder.onLoad({ filter: /composer-model-picker\.css$/ }, async ({ path }) => ({
            contents: await buildModelPickerCss(path), loader: 'text', watchFiles: modelPickerSources,
          }));
          builder.onLoad({ filter: /management\.css$/ }, async ({ path }) => {
            const [result, avatars, atlas] = await Promise.all([
              postcss([tailwindcss({
                content: [join(pluginRoot, 'src/client/**/*.tsx').replaceAll('\\', '/')], prefix: 'af-',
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
              readFile(join(pluginRoot, 'assets', 'avatars', 'group1.webp'), 'base64'),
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
    ...host.outputFiles.map(({ path, text }) => writeChanged(path, text)),
    writeChanged(join(destination, 'client.js'), clientText),
  ]);
}

export async function buildDevelopmentBundle() {
  await buildBundle(developmentBundle);
  const brandIcons = ['openai', 'codex', 'anthropic', 'deepseek-harness'];
  await Promise.all([
    writeChanged(join(developmentBundle, 'cordis.patch.yml'), await readFile(join(pluginRoot, 'cordis.patch.yml'), 'utf8')),
    ...brandIcons.map(async (icon) => {
      const file = `${icon}.svg`;
      const svg = await readFile(join(pluginRoot, 'assets', 'icons', file), 'utf8');
      await writeChanged(join(developmentBundle, 'icons', file), svg);
    }),
  ]);
  const currentManifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  await writeChanged(join(developmentBundle, 'package.json'), JSON.stringify({
    name: currentManifest.name, version: currentManifest.version, type: currentManifest.type,
    exports: currentManifest.exports, dsh: currentManifest.dsh,
  }, null, 2) + '\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildDevelopmentBundle();
}
