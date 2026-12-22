import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { buildBundle, manifest, pluginRoot } from './build.mjs';

const destination = resolve(process.argv[2] ?? pluginRoot);
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Run this script with npm run pack:desktop');

const tempRoot = realpathSync(tmpdir());
const stage = realpathSync(mkdtempSync(join(tempRoot, 'aceharness-pack-')));
if (dirname(stage) !== tempRoot) throw new Error('Staging directory must be inside the system temp directory');
const writeManifest = (value) => writeFileSync(join(stage, 'package.json'), `${JSON.stringify(value, null, 2)}\n`);
const npm = (...args) => execFileSync(process.execPath, [npmCli, ...args], { cwd: stage, stdio: 'inherit' });

try {
  writeManifest(manifest);

  for (const file of ['cordis.patch.yml', 'aceharness-dsl.md', 'assets/material-symbols-LICENSE.txt']) {
    cpSync(join(pluginRoot, file), join(stage, file), { recursive: true });
  }
  cpSync(join(pluginRoot, 'assets', 'icons'), join(stage, 'icons'), { recursive: true });
  await buildBundle(stage, { minify: true });
  mkdirSync(destination, { recursive: true });
  npm('pack', '--ignore-scripts', '--pack-destination', destination);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
