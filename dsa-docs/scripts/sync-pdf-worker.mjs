/**
 * Copies pdf.worker.min.mjs from pdfjs-dist into public/ and optimizes
 * Catalog.getPageDict() + checkLastPage() for large non-linearized handbooks
 * (e.g. 600-page DSA Handbook) so opening Page 1 via HTTP Range requests
 * fetches only the needed chunks instead of all 600 pages upfront.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcWorker = path.join(rootDir, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs');
const destWorker = path.join(rootDir, 'public', 'pdf.worker.min.mjs');

let content = fs.readFileSync(srcWorker, 'utf8');

const patches = [
  {
    name: 'checkLastPage',
    target:
      'if(!Number.isInteger(n))throw new FormatError("Page count is not an integer.");if(n<=1)return;await this.getPage(n-1)',
    replacement:
      'if(!Number.isInteger(n))throw new FormatError("Page count is not an integer.");if(n<=1||(!this.linearization&&n>10))return;await this.getPage(n-1)',
  },
  {
    name: 'toplevelPagesDict eager prefetch',
    target:
      'n===this.toplevelPagesDict&&a instanceof Ref&&!o.has(a)&&o.put(a,s.fetchAsync(a))',
    replacement:
      'h.length<=20&&n===this.toplevelPagesDict&&a instanceof Ref&&!o.has(a)&&o.put(a,s.fetchAsync(a))',
  },
];

for (const patch of patches) {
  if (!content.includes(patch.target)) {
    throw new Error(`Could not locate expected "${patch.name}" snippet in pdf.worker.min.mjs`);
  }
  content = content.replace(patch.target, patch.replacement);
}

fs.writeFileSync(destWorker, content, 'utf8');
console.log(`Synced and optimized ${destWorker} (${content.length} bytes)`);
