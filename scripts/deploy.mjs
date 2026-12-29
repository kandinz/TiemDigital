import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const environment = process.argv.find((arg) => arg.startsWith('--env='))?.slice(6);
if (environment !== 'staging' && environment !== 'production') {
  throw new Error('Specify --env=staging or --env=production');
}

const config = JSON.parse(
  await readFile(new URL('../wrangler.worker.jsonc', import.meta.url), 'utf8'),
);
const target = config.env?.[environment];
if (
  !target ||
  !target.vars?.APP_ORIGIN?.startsWith('https://') ||
  !target.vars.HUB_URL?.startsWith('https://') ||
  target.vars.ENVIRONMENT !== environment ||
  JSON.stringify(target).includes('example.com') ||
  JSON.stringify(target).includes('00000000-0000-0000-0000-000000000000')
) {
  throw new Error(
    `Configure real domain and D1 database_id for env.${environment} in wrangler.worker.jsonc before deploy`,
  );
}

const cli = join(process.cwd(), 'node_modules/wrangler/bin/wrangler.js');
const secretCheck = spawnSync(
  process.execPath,
  [cli, '--config', 'wrangler.worker.jsonc', 'secret', 'list', '--env', environment],
  { encoding: 'utf8' },
);
if (secretCheck.status !== 0) {
  throw new Error('Cannot verify Worker secrets via wrangler secret list');
}

const configuredSecrets = JSON.parse(secretCheck.stdout);
for (const name of ['HUB_SECRET', 'DELIVERY_KEY']) {
  if (!configuredSecrets.some((entry) => entry.name === name)) {
    throw new Error(`Missing required Worker secret: ${name}`);
  }
}

const steps = [
  ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.app.json', '--noEmit'],
  ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.worker.json', '--noEmit'],
  ['node_modules/vite/bin/vite.js', 'build'],
  [cli, '--config', 'wrangler.worker.jsonc', 'deploy', '--env', environment],
];

for (const args of steps) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
