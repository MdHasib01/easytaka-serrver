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

export default router;
