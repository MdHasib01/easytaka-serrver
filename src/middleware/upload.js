import multer from 'multer';
import { ApiError } from '../utils/ApiError.js';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter(_req, file, cb) {
    if (file.mimetype.startsWith('image/')) return cb(null, true);
    cb(ApiError.badRequest('Only image files are allowed'));
  },
});
