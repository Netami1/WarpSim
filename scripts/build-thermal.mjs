// From the repo root, with a temporary WABT install outside the checkout:
//   npm install --prefix <scratch> --ignore-scripts wabt@1.0.37
//   node scripts/build-thermal.mjs <scratch> [solver|assembly]
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';

const wabt = await createRequire(resolve(process.argv[2], 'package.json'))('wabt')();
const name = ['solver', 'assembly'].includes(process.argv[3]) ? process.argv[3] : 'thermalStep';
const source = `src/sim/${name}.wat`;
const module = wabt.parseWat(source, readFileSync(source, 'utf8'));
module.validate();
const bytes = module.toBinary({}).buffer;
const lines = [];
for (let i = 0; i < bytes.length; i += 20) lines.push('  ' + bytes.subarray(i, i + 20).join(', ') + ',');
writeFileSync(`src/sim/${name}.generated.ts`,
  `// Generated from ${name}.wat by scripts/build-thermal.mjs.\nexport const bytes = new Uint8Array([\n` +
  lines.join('\n') + '\n]);\n');
