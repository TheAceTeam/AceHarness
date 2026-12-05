import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBundle, manifest } from './build.mjs';

const source = dirname(fileURLToPath(import.meta.url));
const destination = resolve(process.argv[2] ?? source);
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Run this script with npm run pack:desktop');

const tempRoot = realpathSync(tmpdir());
const stage = realpathSync(mkdtempSync(join(tempRoot, 'aceflow-pack-')));
if (dirname(stage) !== tempRoot) throw new Error('Staging directory must be inside the system temp directory');
const writeManifest = (value) => writeFileSync(join(stage, 'package.json'), `${JSON.stringify(value, null, 2)}\n`);
const npm = (...args) => execFileSync(process.execPath, [npmCli, ...args], { cwd: stage, stdio: 'inherit' });

try {
  writeManifest(manifest);

  for (const file of manifest.files.filter((name) => !name.endsWith('.js'))) {
    cpSync(join(source, file), join(stage, file), { recursive: true });
  }
  await buildBundle(stage, { minify: true });
  mkdirSync(destination, { recursive: true });
  npm('pack', '--ignore-scripts', '--pack-destination', destination);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
