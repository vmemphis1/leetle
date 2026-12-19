import { cpSync, mkdirSync } from 'node:fs';

// Serve the compilers from this origin, outside the initial app bundle.
for (const name of ['java', 'clang']) {
  const src = 'node_modules/@live-codes/' + name + '-wasm';
  const dest = 'public/compilers/' + name;
  mkdirSync(dest, { recursive: true });
  for (const file of ['LICENSE', 'THIRD-PARTY-NOTICES.md']) cpSync(src + '/' + file, dest + '/' + file);
  if (name === 'java') {
    cpSync(src + '/dist', dest, { recursive: true });
  } else {
    cpSync(src + '/assets', dest, { recursive: true });
    cpSync(src + '/dist/clang-wasm.global.js', dest + '/clang.js');
  }
}
