import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import { mkdir, lstat, readFile, realpath, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildDevelopmentBundle, developmentBundle, manifest, modelPickerSources, pluginRoot } from './build.mjs';

const { values } = parseArgs({ options: {
  port: { type: 'string', default: '0' },
  'no-open': { type: 'boolean' },
} });
const port = Number(values.port);
if (!/^\d+$/u.test(values.port) || !Number.isInteger(port) || port > 65535) throw new Error('Invalid preview port');
const launcher = process.env.ACEHARNESS_DSH_CLI ?? process.env.ACEFLOW_DSH_CLI;
const npmCli = process.env.npm_execpath;
if (!launcher && !npmCli) throw new Error('Run npm run dev or set ACEHARNESS_DSH_CLI');

await buildDevelopmentBundle();
const home = join(dirname(developmentBundle), 'home');
const profile = join(home, 'profiles', 'aceflow-dev');
const nodeModules = join(profile, 'node_modules');
const link = join(nodeModules, manifest.name);
await mkdir(nodeModules, { recursive: true });
const existing = await lstat(link).catch((error) => {
  if (error.code === 'ENOENT') return;
  throw error;
});
if (!existing) await symlink(developmentBundle, link, process.platform === 'win32' ? 'junction' : 'dir');
if (await realpath(link) !== await realpath(developmentBundle)) throw new Error('Development profile points to a different plugin');
const profilePackagePath = join(profile, 'package.json');
const existingProfile = await readFile(profilePackagePath, 'utf8').catch((error) => {
  if (error.code === 'ENOENT') return undefined;
  throw error;
});
const profilePackage = existingProfile ? JSON.parse(existingProfile) : {
  name: 'dsh-profile-aceflow-dev',
  private: true,
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
};
const existingBundles = profilePackage.dsh?.profile?.bundles;
const profileBundles = Array.isArray(existingBundles)
  ? existingBundles.filter((bundle) => bundle !== 'dsh-plugin-aceflow' && bundle !== manifest.name)
  : ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'];
profilePackage.dsh = {
  ...profilePackage.dsh,
  profile: { ...profilePackage.dsh?.profile, bundles: [...profileBundles, manifest.name] },
};
await writeFile(profilePackagePath, JSON.stringify(profilePackage, null, 2) + '\n');
await writeFile(join(profile, 'cordis.yml'), '[]\n', { flag: 'wx' }).catch((error) => {
  if (error.code !== 'EEXIST') throw error;
});
// DSH persists model providers and defaults in this patch after initial setup.
await writeFile(join(profile, 'cordis.patch.yml'), [
  '- id: hmr', '  disabled: false', '  config:',
  `    root: [${JSON.stringify(developmentBundle.replaceAll('\\', '/'))}]`,
].join('\n') + '\n', { flag: 'wx' }).catch((error) => {
  if (error.code !== 'EEXIST') throw error;
});

let timer;
let work = Promise.resolve();
function rebuild() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    work = work.then(buildDevelopmentBundle)
      .then(() => console.log('[ACEHarness] bundle rebuilt'))
      .catch((error) => console.error(error));
  }, 120);
}
const watchers = [
  watch(pluginRoot, (_event, file) => {
    if (file === 'package.json' || file === 'cordis.patch.yml') rebuild();
  }),
  watch(join(pluginRoot, 'src'), { recursive: true }, (_event, file) => {
    if (!file || /\.(?:ts|tsx|css|json)$/u.test(file)) rebuild();
  }),
  watch(join(pluginRoot, 'assets'), { recursive: true }, rebuild),
  ...modelPickerSources.map((path) => watch(path, rebuild)),
  watch(join(pluginRoot, '..', 'src', 'components'), (_event, file) => {
    if (file === 'SpriteAvatar.tsx' || file === 'StateMachineDiagram.tsx') rebuild();
  }),
  watch(join(pluginRoot, '..', 'src', 'components', 'workflow'), (_event, file) => {
    if (file === 'WorkflowGraphLegend.tsx' || file === 'WorkflowScriptExecution.tsx') rebuild();
  }),
  watch(join(pluginRoot, '..', 'src', 'styles'), (_event, file) => {
    if (file === 'globals.css') rebuild();
  }),
];
const command = launcher ? [launcher] : [npmCli, 'exec', '--yes', '--package=@deepseek-ai/dsh@0.2.2-rc.5', '--', 'dsh'];
const args = ['--profile', 'aceflow-dev', '--host', '127.0.0.1', '--port', String(port)];
if (values['no-open']) args.push('--no-open');
const child = spawn(process.execPath, [...command, ...args], {
  cwd: pluginRoot, env: { ...process.env, DSH_HOME: home }, stdio: 'inherit', windowsHide: true,
});

function close() {
  clearTimeout(timer);
  for (const watcher of watchers) watcher.close();
  child.kill();
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
child.once('error', (error) => { console.error(error.message); close(); process.exitCode = 1; });
child.once('exit', (code, signal) => {
  clearTimeout(timer);
  for (const watcher of watchers) watcher.close();
  process.exitCode = code ?? (signal === 'SIGINT' || signal === 'SIGTERM' ? 0 : 1);
});
