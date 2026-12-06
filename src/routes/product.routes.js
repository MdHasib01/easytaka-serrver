import { Router } from 'express';
import { protect, authorize } from '../middleware/auth.js';
import { imageUpload } from '../middleware/upload.js';
import {
  listProducts,
  getProduct,
  createProduct,
  updateProduct,
  uploadProductImage,
  removeProductThumbnail,
  addScript,
  updateScript,
  deleteScript,
  addCompetitor,
  updateCompetitor,
  deleteCompetitor,
} from '../controllers/product.controller.js';

/** Product Hub — mounted at /api/products */
const router = Router();
router.use(protect);
router.get('/', listProducts);
router.get('/:slug', getProduct);
router.post('/', authorize('admin'), createProduct);
router.patch('/:slug', authorize('admin'), updateProduct);
router.post('/:slug/image', authorize('admin'), imageUpload.single('image'), uploadProductImage);
router.delete('/:slug/thumbnail', authorize('admin'), removeProductThumbnail);

// Communication scripts: admins and managers.
router.post('/:slug/scripts', authorize('admin', 'manager'), addScript);
router.patch('/:slug/scripts/:scriptId', authorize('admin', 'manager'), updateScript);
router.delete('/:slug/scripts/:scriptId', authorize('admin', 'manager'), deleteScript);

// Competitors: admins only (multipart, optional "image" logo). Managers may only edit scripts.
router.post('/:slug/competitors', authorize('admin'), imageUpload.single('image'), addCompetitor);
router.patch('/:slug/competitors/:competitorId', authorize('admin'), imageUpload.single('image'), updateCompetitor);
router.delete('/:slug/competitors/:competitorId', authorize('admin'), deleteCompetitor);

export default router;
