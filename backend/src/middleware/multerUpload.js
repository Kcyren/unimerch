// src/middleware/multerUpload.js
// Multer middleware for handling file uploads in memory.
// COR documents: accepts PDF, JPEG, PNG up to 5 MB.

const multer = require('multer');

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

// Store file in memory buffer — we stream it directly to Supabase Storage
const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  if (ALLOWED_MIME_TYPES.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Only JPEG, PNG, and PDF files are accepted for COR upload.'), false);
  }
};

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE_BYTES },
  fileFilter,
});

// ── Named upload configs ──────────────────────────────────────────────────────

// Single COR file — field name must be "corFile" in the form submission
const uploadCOR = upload.single('corFile');

// GCash proof image — field name must be "proofImage"
const uploadProof = upload.single('proofImage');

// ── Multer error wrapper ──────────────────────────────────────────────────────
// Converts Multer errors into standard JSON 400 responses
const handleMulterError = (uploadFn) => (req, res, next) => {
  uploadFn(req, res, (err) => {
    if (!err) return next();

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ message: 'File too large. Maximum size is 5 MB.' });
      }
      return res.status(400).json({ message: `Upload error: ${err.message}` });
    }

    // fileFilter rejection
    return res.status(400).json({ message: err.message });
  });
};

module.exports = { uploadCOR, uploadProof, handleMulterError };
