import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PRODUCTION, shellLine, siteDeployCommands } from './plan';

// Publishes the built site to production: `npm run deploy:site --workspace web`.
//
// Without --execute it prints the commands and runs nothing. With --execute it
// needs the AWS CLI, credentials for the production account, a deployed
// MuseRecipesProd stack, and a fresh `npm run build`.

const args = process.argv.slice(2);
const unknown = args.filter((arg) => arg !== '--execute');
if (unknown.length > 0) {
  console.error(`Unknown argument: ${unknown.join(' ')}\nUsage: deploy:site [--execute]`);
  process.exit(2);
}
const execute = args.includes('--execute');
const distDir = fileURLToPath(new URL('../dist', import.meta.url));

if (!execute) {
  const commands = siteDeployCommands({
    distDir,
    bucket: `<${PRODUCTION.bucketOutput}>`,
    distributionId: `<${PRODUCTION.distributionOutput}>`,
  });
  console.log(
    `Dry run: nothing was run. With --execute, after reading the two <outputs> ` +
      `from the ${PRODUCTION.stackName} stack, this would run:\n`,
  );
  for (const command of commands) console.log(`  ${shellLine(command)}`);
  process.exit(0);
}

if (!existsSync(`${distDir}/index.html`)) {
  console.error(`No build at ${distDir}. Run "npm run build" first.`);
  process.exit(1);
}

const outputs = JSON.parse(
  execFileSync(
    'aws',
    [
      'cloudformation',
      'describe-stacks',
      '--stack-name',
      PRODUCTION.stackName,
      '--region',
      PRODUCTION.region,
      '--query',
      'Stacks[0].Outputs',
      '--output',
      'json',
    ],
    { encoding: 'utf8' },
  ),
) as { OutputKey: string; OutputValue: string }[];

const output = (key: string): string => {
  const value = outputs.find((o) => o.OutputKey === key)?.OutputValue;
  if (!value) throw new Error(`Stack ${PRODUCTION.stackName} has no output ${key}`);
  return value;
};

for (const [command, ...commandArgs] of siteDeployCommands({
  distDir,
  bucket: output(PRODUCTION.bucketOutput),
  distributionId: output(PRODUCTION.distributionOutput),
})) {
  if (!command) continue;
  console.log(`\n$ ${shellLine([command, ...commandArgs])}`);
  execFileSync(command, commandArgs, { stdio: 'inherit' });
}
