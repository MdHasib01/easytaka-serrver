/**
 * Translates the product details shown on /products/:id into Bangla (src/data/products.bn.json):
 * tagline, category, overview, target audience, highlights and the approved scripts.
 *
 *   npm run migrate:products-bn              → apply
 *   npm run migrate:products-bn -- --dry-run → only list what would change
 *
 * A field is replaced only while it still holds the original English text from
 * src/data/products.seed.json, so anything an admin has edited since is kept, and re-running is a
 * no-op. The English originals stay in products.seed.json.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { connectDB, disconnectDB } from '../config/db.js';
import { Product } from '../models/Product.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const readJson = (name) => JSON.parse(fs.readFileSync(path.resolve(here, '../data', name), 'utf8'));
const dryRun = process.argv.includes('--dry-run');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function run() {
  const english = new Map(readJson('products.seed.json').map((p) => [p.slug, p]));
  const bangla = readJson('products.bn.json');
  await connectDB();

  let updated = 0;
  for (const [slug, bn] of Object.entries(bangla)) {
    const en = english.get(slug);
    const product = await Product.findOne({ slug });
    if (!product || !en) {
      console.warn(`skip ${slug}: ${product ? 'no English source' : 'not in database'}`);
      continue;
    }

    const changes = [];
    for (const field of ['tagline', 'category', 'overview']) {
      if (bn[field] && product[field] === en[field]) {
        product[field] = bn[field];
        changes.push(field);
      }
    }
    for (const field of ['targetAudience', 'benefits']) {
      if (bn[field] && same([...product[field]], en[field])) {
        product[field] = bn[field];
        changes.push(field);
      }
    }

    const enScripts = new Map(en.scripts.map((sc) => [sc.title, sc.content]));
    for (const script of product.scripts) {
      const tr = bn.scripts?.[script.title];
      if (tr && enScripts.get(script.title) === script.content) {
        changes.push(`script "${script.title}"`);
        script.title = tr.title;
        script.content = tr.content;
      }
    }

    if (changes.length === 0) {
      console.log(`${slug}: already up to date`);
      continue;
    }
    console.log(`${slug}: ${changes.join(', ')}`);
    if (!dryRun) await product.save();
    updated++;
  }
  console.log(`${dryRun ? '[dry run] would update' : 'Updated'} ${updated} product(s).`);
}

run()
  .catch((err) => {
    console.error('Bangla migration failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
