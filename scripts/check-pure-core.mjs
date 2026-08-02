// Guards the "shared pure core" invariant relied on by web/:
// these src/ modules must stay importable outside React Native, because the
// web dashboard imports them directly via a Vite alias. Run with:
//   node scripts/check-pure-core.mjs
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const PURE = [
  'types', 'dates', 'load', 'load-form', 'hrv', 'wellness',
  'readiness', 'rpe', 'csv', 'theme', 'messages', 'merge', 'defaults',
  'health', 'num', 'training-plan', 'fitness', 'weekly-template',
];
const BANNED = /from\s+['"](react-native|expo|@expo|react)\b|require\(['"](react-native|expo)/;

let bad = 0;
for (const m of PURE) {
  const filePath = path.join(repoRoot, 'src', `${m}.ts`);
  const src = readFileSync(filePath, 'utf8');
  if (BANNED.test(src)) {
    console.error(`IMPURE: src/${m}.ts imports react-native/expo/react`);
    bad++;
  }
}

if (bad === 0) {
  console.log(`OK — all ${PURE.length} pure modules are RN/expo-free.`);
} else {
  console.error(`${bad} module(s) failed the purity check.`);
}
process.exit(bad ? 1 : 0);
