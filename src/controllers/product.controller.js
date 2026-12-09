import mongoose from 'mongoose';
import { Product, MAX_SCRIPTS_PER_PRODUCT, MAX_COMPETITORS_PER_PRODUCT } from '../models/Product.js';
import { ApiError } from '../utils/ApiError.js';
import { isAdminRole } from '../models/User.js';
import { money, requireStr, str } from '../utils/rewardInput.js';
import { destroyImage, uploadBuffer } from '../utils/cloudinaryUpload.js';
import { emitToMembers } from '../realtime/socket.js';

const isAdmin = (req) => isAdminRole(req.user.role);
const IMAGE_KINDS = ['image', 'thumbnail'];

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** First free slug: "name", then "name-2", "name-3", ... */
async function uniqueSlug(base) {
  const root = slugify(base) || 'product';
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? root : `${root}-${n}`;
    if (!(await Product.exists({ slug: candidate }))) return candidate;
  }
  throw ApiError.badRequest('Could not find a free id for this product');
}

/**
 * Finds a product by its public slug. Inactive products are visible to admins only, and so are the
 * details of products whose details aren't published yet.
 */
async function findBySlug(req) {
  const slug = slugify(req.params.slug);
  const product = slug ? await Product.findOne({ slug }) : null;
  if (!product || (!product.isActive && !isAdmin(req))) throw ApiError.notFound('Product not found');
  if (!product.detailsPublished && !isAdmin(req)) {
    throw ApiError.forbidden('This product’s details are not published yet');
  }
  return product;
}

/** Fields a non-admin may see on the card of a product whose details aren't published. */
const CARD_FIELDS = ['id', 'name', 'tagline', 'category', 'priceBdt', 'imageUrl', 'thumbnailUrl', 'accentColor', 'sortOrder', 'isActive', 'detailsPublished'];

/** The product as the requester may see it: whole for admins or when published, else card only. */
function forViewer(req, product) {
  const json = product.toJSON();
  if (json.detailsPublished || isAdmin(req)) return json;
  const card = { overview: '', targetAudience: [], benefits: [], faqs: [], scripts: [], trainingVideos: [], materials: [], competitors: [] };
  for (const key of CARD_FIELDS) if (json[key] !== undefined) card[key] = json[key];
  return card;
}

function stringList(value, label, { maxItems = 20, maxLen = 300 } = {}) {
  if (!Array.isArray(value)) throw ApiError.badRequest(`${label} must be a list`);
  if (value.length > maxItems) throw ApiError.badRequest(`${label}: at most ${maxItems} items`);
  return value.map((v) => str(v, maxLen)).filter(Boolean);
}

function objectList(value, label, fields, { maxItems = 30 } = {}) {
  if (!Array.isArray(value)) throw ApiError.badRequest(`${label} must be a list`);
  if (value.length > maxItems) throw ApiError.badRequest(`${label}: at most ${maxItems} items`);
  return value.map((item, i) => {
    const out = {};
    for (const [key, { max, required }] of Object.entries(fields)) {
      out[key] = required ? requireStr(item?.[key], `${label} #${i + 1} ${key}`, max) : str(item?.[key], max);
    }
    return out;
  });
}

function readProductBody(body, partial) {
  const out = {};
  const has = (k) => body[k] !== undefined;

  if (!partial || has('name')) out.name = requireStr(body.name, 'Name', 120);
  if (!partial || has('priceBdt')) out.priceBdt = money(body.priceBdt, 'Price', { min: 0, max: 10_000_000 });
  if (has('tagline')) out.tagline = str(body.tagline, 200);
  if (has('category')) out.category = str(body.category, 80) || 'Wellness';
  if (has('overview')) out.overview = str(body.overview, 4000);
  if (has('accentColor')) {
    const c = str(body.accentColor, 20);
    if (c && !/^#[0-9a-f]{3,8}$/i.test(c)) throw ApiError.badRequest('Accent colour must be a hex colour like #6366F1');
    out.accentColor = c || '#6366F1';
  }
  if (has('targetAudience')) out.targetAudience = stringList(body.targetAudience, 'Target audience');
  if (has('benefits')) out.benefits = stringList(body.benefits, 'Benefits');
  if (has('faqs')) {
    out.faqs = objectList(body.faqs, 'FAQ', {
      question: { max: 300, required: true },
      answer: { max: 2000, required: true },
    });
  }
  if (has('scripts')) {
    out.scripts = objectList(
      body.scripts,
      'Script',
      {
        title: { max: 120, required: true },
        type: { max: 40, required: true },
        content: { max: 3000, required: true },
      },
      { maxItems: MAX_SCRIPTS_PER_PRODUCT }
    ).map((sc) => ({ ...sc, type: normalizeScriptType(sc.type) }));
  }
  if (has('trainingVideos')) {
    out.trainingVideos = objectList(body.trainingVideos, 'Training video', {
      title: { max: 160, required: true },
      duration: { max: 20 },
      instructor: { max: 80 },
      summary: { max: 1000 },
    });
  }
  if (has('materials')) {
    out.materials = objectList(body.materials, 'Material', {
      title: { max: 160, required: true },
      format: { max: 60 },
      size: { max: 30 },
      description: { max: 1000 },
    });
  }
  if (has('sortOrder')) {
    const n = Number(body.sortOrder);
    if (!Number.isInteger(n)) throw ApiError.badRequest('Sort order must be a whole number');
    out.sortOrder = n;
  }
  if (has('isActive')) out.isActive = Boolean(body.isActive);
  if (has('detailsPublished')) out.detailsPublished = Boolean(body.detailsPublished);
  return out;
}

/** "inbox reply" → "Inbox Reply"; collapses spaces so the same type isn't listed twice. */
function normalizeScriptType(value) {
  return str(value, 40)
    .replace(/\s+/g, ' ')
    .replace(/(^|\s)\S/g, (ch) => ch.toUpperCase());
}

function readScriptBody(body, partial) {
  const out = {};
  if (!partial || body.title !== undefined) out.title = requireStr(body.title, 'Script title', 120);
  if (!partial || body.type !== undefined) {
    out.type = normalizeScriptType(body.type);
    if (!out.type) throw ApiError.badRequest('Script type is required');
  }
  if (!partial || body.content !== undefined) out.content = requireStr(body.content, 'Script text', 3000);
  return out;
}

function findScript(product, scriptId) {
  const script = mongoose.isValidObjectId(scriptId) ? product.scripts.id(scriptId) : null;
  if (!script) throw ApiError.notFound('Script not found');
  return script;
}

const announce = (slug) => emitToMembers('products:changed', { slug, at: Date.now() });

// GET /api/products          → active products, in catalog order
// GET /api/products?all=1    → (admin) also inactive ones
export async function listProducts(req, res) {
  const filter = isAdmin(req) && req.query.all === '1' ? {} : { isActive: true };
  const products = await Product.find(filter).sort({ sortOrder: 1, createdAt: 1 }).limit(500);
  res.json({ success: true, products: products.map((p) => forViewer(req, p)) });
}

// GET /api/products/:slug — 403 for non-admins while the details aren't published
export async function getProduct(req, res) {
  const product = await findBySlug(req);
  res.json({ success: true, product });
}

// POST /api/products (admin) — JSON body; images are added with POST /:slug/image
export async function createProduct(req, res) {
  const body = req.body ?? {};
  const data = readProductBody(body, false);
  const slug = await uniqueSlug(str(body.slug, 80) || data.name);
  const last = await Product.findOne().sort({ sortOrder: -1 }).select('sortOrder');
  const product = await Product.create({
    sortOrder: (last?.sortOrder ?? -1) + 1,
    ...data,
    slug,
    createdBy: req.user._id,
  });
  announce(product.slug);
  res.status(201).json({ success: true, product });
}

// PATCH /api/products/:slug (admin) — any subset of the fields; the slug never changes
export async function updateProduct(req, res) {
  const product = await findBySlug(req);
  product.set(readProductBody(req.body ?? {}, true));
  await product.save();
  announce(product.slug);
  res.json({ success: true, product });
}

// POST /api/products/:slug/image (admin) — multipart: image, kind = "image" (default) | "thumbnail"
export async function uploadProductImage(req, res) {
  const product = await findBySlug(req);
  if (!req.file) throw ApiError.badRequest('No image provided (field name: "image")');
  const kind = str(req.body?.kind, 20) || 'image';
  if (!IMAGE_KINDS.includes(kind)) throw ApiError.badRequest('kind must be "image" or "thumbnail"');

  const uploaded = await uploadBuffer(req.file.buffer, `products/${product.slug}`);
  const previous = product[kind]?.publicId;
  product[kind] = { url: uploaded.url, publicId: uploaded.publicId };
  await product.save();
  if (previous && previous !== uploaded.publicId) await destroyImage(previous);

  announce(product.slug);
  res.json({ success: true, product });
}

// DELETE /api/products/:slug/thumbnail (admin) — cards fall back to the main image
export async function removeProductThumbnail(req, res) {
  const product = await findBySlug(req);
  const previous = product.thumbnail?.publicId;
  product.thumbnail = { url: '', publicId: '' };
  await product.save();
  if (previous) await destroyImage(previous);
  announce(product.slug);
  res.json({ success: true, product });
}

// ── Scripts (admins & managers) ─────────────────────────────────────────────

// POST /api/products/:slug/scripts — { title, type, content }
export async function addScript(req, res) {
  const product = await findBySlug(req);
  if (product.scripts.length >= MAX_SCRIPTS_PER_PRODUCT) {
    throw ApiError.badRequest(`A product can have at most ${MAX_SCRIPTS_PER_PRODUCT} scripts`);
  }
  product.scripts.push(readScriptBody(req.body ?? {}, false));
  await product.save();
  announce(product.slug);
  res.status(201).json({ success: true, product });
}

// PATCH /api/products/:slug/scripts/:scriptId — any of { title, type, content }
export async function updateScript(req, res) {
  const product = await findBySlug(req);
  findScript(product, req.params.scriptId).set(readScriptBody(req.body ?? {}, true));
  await product.save();
  announce(product.slug);
  res.json({ success: true, product });
}

// DELETE /api/products/:slug/scripts/:scriptId
export async function deleteScript(req, res) {
  const product = await findBySlug(req);
  findScript(product, req.params.scriptId).deleteOne();
  await product.save();
  announce(product.slug);
  res.json({ success: true, product });
}

// ── Competitors (admins & managers) ─────────────────────────────────────────

/** Accepts "facebook.com/brand" as well as full links; only http(s) is allowed. */
function linkOrEmpty(value, label) {
  let s = str(value, 600);
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s.replace(/^\/+/, '')}`;
  let url;
  try {
    url = new URL(s);
  } catch {
    throw ApiError.badRequest(`${label} is not a valid link`);
  }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname.includes('.')) {
    throw ApiError.badRequest(`${label} must be a web link (https://…)`);
  }
  return url.toString();
}

function readCompetitorBody(body) {
  return {
    name: requireStr(body.name, 'Competitor name', 120),
    kind: body.kind === 'indirect' ? 'indirect' : 'direct',
    facebookUrl: linkOrEmpty(body.facebookUrl, 'Facebook page'),
    websiteUrl: linkOrEmpty(body.websiteUrl, 'Website'),
    details: str(body.details, 3000),
  };
}

function findCompetitor(product, competitorId) {
  const competitor = mongoose.isValidObjectId(competitorId) ? product.competitors.id(competitorId) : null;
  if (!competitor) throw ApiError.notFound('Competitor not found');
  return competitor;
}

const competitorFolder = (product) => `products/${product.slug}/competitors`;

// POST /api/products/:slug/competitors — multipart: name, facebookUrl?, websiteUrl?, details?, image?
export async function addCompetitor(req, res) {
  const product = await findBySlug(req);
  if (product.competitors.length >= MAX_COMPETITORS_PER_PRODUCT) {
    throw ApiError.badRequest(`A product can have at most ${MAX_COMPETITORS_PER_PRODUCT} competitors`);
  }
  const data = readCompetitorBody(req.body ?? {});
  if (req.file) {
    const img = await uploadBuffer(req.file.buffer, competitorFolder(product));
    data.image = { url: img.url, publicId: img.publicId };
  }
  product.competitors.push(data);
  try {
    await product.save();
  } catch (err) {
    if (data.image) await destroyImage(data.image.publicId);
    throw err;
  }
  announce(product.slug);
  res.status(201).json({ success: true, product });
}

// PATCH /api/products/:slug/competitors/:competitorId — same fields (all replaced); removeImage=1 drops the logo
export async function updateCompetitor(req, res) {
  const product = await findBySlug(req);
  const competitor = findCompetitor(product, req.params.competitorId);
  const data = readCompetitorBody(req.body ?? {});
  const previous = competitor.image?.publicId;

  if (req.file) {
    const img = await uploadBuffer(req.file.buffer, competitorFolder(product));
    data.image = { url: img.url, publicId: img.publicId };
  } else if (req.body?.removeImage === '1' || req.body?.removeImage === true) {
    data.image = { url: '', publicId: '' };
  }
  competitor.set(data);
  await product.save();
  if (data.image && previous && previous !== data.image.publicId) await destroyImage(previous);

  announce(product.slug);
  res.json({ success: true, product });
}

// DELETE /api/products/:slug/competitors/:competitorId
export async function deleteCompetitor(req, res) {
  const product = await findBySlug(req);
  const competitor = findCompetitor(product, req.params.competitorId);
  const publicId = competitor.image?.publicId;
  competitor.deleteOne();
  await product.save();
  if (publicId) await destroyImage(publicId);
  announce(product.slug);
  res.json({ success: true, product });
}
