import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('./',import.meta.url);
const source = name => new URL(name,root);
const result = await build({
  absWorkingDir:fileURLToPath(root),
  entryPoints:['src/dj.js'],
  bundle:true,
  minify:true,
  format:'iife',
  platform:'browser',
  legalComments:'inline',
  write:false,
});
const html = await readFile(source('src/dj.html'),'utf8');
await mkdir(source('dist/'),{recursive:true});
await writeFile(source('dist/dj.html'),html);
await writeFile(source('dist/dj.js'),result.outputFiles[0].contents);
