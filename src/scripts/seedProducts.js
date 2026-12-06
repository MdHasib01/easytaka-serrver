/**
 * Seeds the Product Hub from src/data/products.seed.json and uploads each product's image and
 * card thumbnail (from client/public) to Cloudinary under easytaka/products/<slug>.
 *
 *   npm run seed:products            → adds missing products; existing ones are left alone
 *   npm run seed:products -- --force → also overwrites the text details of existing products
 *
 * Images are uploaded only when a product has no Cloudinary image yet, so re-running is safe.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { connectDB, disconnectDB } from '../config/db.js';
import { Product } from '../models/Product.js';
import { uploadBuffer } from '../utils/cloudinaryUpload.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SEED_FILE = path.resolve(here, '../data/products.seed.json');
const CLIENT_PUBLIC = path.resolve(here, '../../../client/public');
const force = process.argv.includes('--force');

async function uploadLocal(file, slug) {
  if (!file) return null;
  const abs = path.join(CLIENT_PUBLIC, file.replace(/^\/+/, ''));
  if (!abs.startsWith(CLIENT_PUBLIC) || !fs.existsSync(abs)) {
    console.warn(`  ! image not found: ${file}`);
    return null;
  }
  const img = await uploadBuffer(fs.readFileSync(abs), `products/${slug}`);
  return { url: img.url, publicId: img.publicId };
}

async function run() {
  const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
  await connectDB();

  for (const item of seed) {
    const { imageFile, thumbnailFile, ...details } = item;
    let product = await Product.findOne({ slug: details.slug });
    const isNew = !product;

    if (isNew) product = new Product(details);
    else if (force) product.set(details);

    if (!product.image?.publicId) {
      const image = await uploadLocal(imageFile, details.slug);
      if (image) product.image = image;
    }
    if (!product.thumbnail?.publicId) {
      const thumb = await uploadLocal(thumbnailFile, details.slug);
      if (thumb) product.thumbnail = thumb;
    }

    const changed = product.isModified();
    await product.save();
    console.log(`${isNew ? 'created' : changed ? 'updated' : 'unchanged'}: ${product.slug} → ${product.image?.url || '(no image)'}`);
  }
}

run()
  .catch((err) => {
    console.error('Product seed failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
