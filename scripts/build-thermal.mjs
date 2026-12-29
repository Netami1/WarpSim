// From the repo root, with a temporary WABT install outside the checkout:
//   npm install --prefix <scratch> --ignore-scripts wabt@1.0.37
//   node scripts/build-thermal.mjs <scratch>
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';

const wabt = await createRequire(resolve(process.argv[2], 'package.json'))('wabt')();
const source = 'src/sim/thermalStep.wat';
const module = wabt.parseWat(source, readFileSync(source, 'utf8'));
module.validate();
const bytes = module.toBinary({}).buffer;
const lines = [];
for (let i = 0; i < bytes.length; i += 20) lines.push('  ' + bytes.subarray(i, i + 20).join(', ') + ',');
writeFileSync('src/sim/thermalStep.generated.ts',
  '// Generated from thermalStep.wat by scripts/build-thermal.mjs.\nexport const bytes = new Uint8Array([\n' +
  lines.join('\n') + '\n]);\n');
