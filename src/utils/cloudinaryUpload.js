import cloudinary from '../config/cloudinary.js';

const ROOT_FOLDER = 'easytaka';

function sanitizeFolder(folder) {
  const clean = String(folder || 'misc')
    .toLowerCase()
    .replace(/[^a-z0-9/_-]/g, '')
    .replace(/\.\./g, '')
    .replace(/^\/+|\/+$/g, '');
  return `${ROOT_FOLDER}/${clean || 'misc'}`;
}

/** Upload an in-memory buffer (from multer) to Cloudinary. */
export function uploadBuffer(buffer, folder) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder: sanitizeFolder(folder), resource_type: 'image' },
      (error, result) => {
        if (error) return reject(error);
        resolve({
          url: result.secure_url,
          publicId: result.public_id,
          width: result.width,
          height: result.height,
          format: result.format,
          bytes: result.bytes,
        });
      }
    );
    stream.end(buffer);
  });
}

export async function destroyImage(publicId) {
  if (!publicId) return;
  try {
    await cloudinary.uploader.destroy(publicId);
  } catch (err) {
    console.warn(`Cloudinary destroy failed for ${publicId}:`, err.message);
  }
}
