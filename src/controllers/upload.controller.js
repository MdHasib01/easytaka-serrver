import { ApiError } from '../utils/ApiError.js';
import { uploadBuffer } from '../utils/cloudinaryUpload.js';

// POST /api/uploads/image  (multipart: image, folder?)
export async function uploadImage(req, res) {
  if (!req.file) throw ApiError.badRequest('No image provided (field name: "image")');
  const image = await uploadBuffer(req.file.buffer, req.body?.folder || 'misc');
  res.status(201).json({ success: true, image });
}
