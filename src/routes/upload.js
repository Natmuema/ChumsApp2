const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs').promises;
const { auth } = require('../middleware/auth');

const router = express.Router();

// Create uploads directory if it doesn't exist
const uploadsDir = path.join(__dirname, '../../uploads');
fs.mkdir(uploadsDir, { recursive: true }).catch(console.error);

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadPath = path.join(uploadsDir, file.fieldname);
    fs.mkdir(uploadPath, { recursive: true })
      .then(() => cb(null, uploadPath))
      .catch(cb);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const ext = path.extname(file.originalname);
    cb(null, `${file.fieldname}-${uniqueSuffix}${ext}`);
  }
});

const fileFilter = (req, file, cb) => {
  // Check file type
  const allowedTypes = {
    'image/jpeg': true,
    'image/png': true,
    'image/gif': true,
    'image/webp': true
  };

  if (allowedTypes[file.mimetype]) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only JPEG, PNG, GIF, and WebP images are allowed.'), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: parseInt(process.env.MAX_FILE_SIZE) || 5 * 1024 * 1024, // 5MB default
    files: 5 // Maximum 5 files per request
  }
});

/**
 * @route   POST /api/v1/upload/avatar
 * @desc    Upload user avatar
 * @access  Private
 */
router.post('/avatar', auth, upload.single('avatar'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'No file uploaded'
      });
    }

    const fileUrl = `/uploads/avatar/${req.file.filename}`;
    
    // Update user's avatar
    req.user.profile.avatar = fileUrl;
    await req.user.save();

    res.json({
      success: true,
      message: 'Avatar uploaded successfully',
      data: {
        url: fileUrl,
        filename: req.file.filename,
        size: req.file.size
      }
    });

  } catch (error) {
    console.error('Upload avatar error:', error);
    
    // Clean up uploaded file if there was an error
    if (req.file) {
      fs.unlink(req.file.path).catch(console.error);
    }

    res.status(500).json({
      success: false,
      message: 'Server error uploading avatar'
    });
  }
});

/**
 * @route   POST /api/v1/upload/event-cover
 * @desc    Upload event cover image
 * @access  Private
 */
router.post('/event-cover', auth, upload.single('cover'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'No file uploaded'
      });
    }

    const fileUrl = `/uploads/cover/${req.file.filename}`;

    res.json({
      success: true,
      message: 'Event cover uploaded successfully',
      data: {
        url: fileUrl,
        filename: req.file.filename,
        size: req.file.size
      }
    });

  } catch (error) {
    console.error('Upload event cover error:', error);
    
    // Clean up uploaded file if there was an error
    if (req.file) {
      fs.unlink(req.file.path).catch(console.error);
    }

    res.status(500).json({
      success: false,
      message: 'Server error uploading event cover'
    });
  }
});

/**
 * @route   POST /api/v1/upload/event-gallery
 * @desc    Upload event gallery images
 * @access  Private
 */
router.post('/event-gallery', auth, upload.array('gallery', 5), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No files uploaded'
      });
    }

    const uploadedFiles = req.files.map(file => ({
      url: `/uploads/gallery/${file.filename}`,
      filename: file.filename,
      size: file.size,
      originalName: file.originalname
    }));

    res.json({
      success: true,
      message: `${uploadedFiles.length} images uploaded successfully`,
      data: {
        files: uploadedFiles,
        totalFiles: uploadedFiles.length
      }
    });

  } catch (error) {
    console.error('Upload gallery error:', error);
    
    // Clean up uploaded files if there was an error
    if (req.files) {
      req.files.forEach(file => {
        fs.unlink(file.path).catch(console.error);
      });
    }

    res.status(500).json({
      success: false,
      message: 'Server error uploading gallery images'
    });
  }
});

/**
 * @route   POST /api/v1/upload/badge-image
 * @desc    Upload badge/POAP image
 * @access  Private
 */
router.post('/badge-image', auth, upload.single('badge'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'No file uploaded'
      });
    }

    const fileUrl = `/uploads/badge/${req.file.filename}`;

    res.json({
      success: true,
      message: 'Badge image uploaded successfully',
      data: {
        url: fileUrl,
        filename: req.file.filename,
        size: req.file.size
      }
    });

  } catch (error) {
    console.error('Upload badge error:', error);
    
    // Clean up uploaded file if there was an error
    if (req.file) {
      fs.unlink(req.file.path).catch(console.error);
    }

    res.status(500).json({
      success: false,
      message: 'Server error uploading badge image'
    });
  }
});

/**
 * @route   DELETE /api/v1/upload/:filename
 * @desc    Delete uploaded file
 * @access  Private
 */
router.delete('/:filename', auth, async (req, res) => {
  try {
    const { filename } = req.params;
    const { type = 'avatar' } = req.query; // avatar, cover, gallery, badge

    // Security: Only allow deletion of files uploaded by the current user
    // In a production app, you'd want to track file ownership in the database
    
    const filePath = path.join(uploadsDir, type, filename);
    
    try {
      await fs.access(filePath);
      await fs.unlink(filePath);
      
      res.json({
        success: true,
        message: 'File deleted successfully'
      });
    } catch (error) {
      if (error.code === 'ENOENT') {
        return res.status(404).json({
          success: false,
          message: 'File not found'
        });
      }
      throw error;
    }

  } catch (error) {
    console.error('Delete file error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error deleting file'
    });
  }
});

/**
 * @route   GET /api/v1/upload/presigned-url
 * @desc    Get presigned URL for direct upload (for cloud storage)
 * @access  Private
 */
router.get('/presigned-url', auth, async (req, res) => {
  try {
    const { filename, filetype, category = 'general' } = req.query;

    if (!filename || !filetype) {
      return res.status(400).json({
        success: false,
        message: 'Filename and filetype are required'
      });
    }

    // Validate file type
    const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (!allowedTypes.includes(filetype)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid file type'
      });
    }

    // In a production app with cloud storage (AWS S3, Google Cloud, etc.)
    // you would generate a presigned URL here
    // For now, we'll return a mock response
    
    const mockPresignedUrl = `https://api.lumaclone.com/upload/direct/${category}/${filename}`;
    
    res.json({
      success: true,
      message: 'Presigned URL generated',
      data: {
        uploadUrl: mockPresignedUrl,
        publicUrl: `/uploads/${category}/${filename}`,
        expiresIn: 3600, // 1 hour
        fields: {
          'Content-Type': filetype,
          'x-amz-meta-user-id': req.user._id.toString()
        }
      }
    });

  } catch (error) {
    console.error('Generate presigned URL error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error generating presigned URL'
    });
  }
});

/**
 * @route   GET /api/v1/upload/my-files
 * @desc    Get user's uploaded files
 * @access  Private
 */
router.get('/my-files', auth, async (req, res) => {
  try {
    const { type, page = 1, limit = 20 } = req.query;

    // In a production app, you'd track file uploads in the database
    // For now, we'll return a mock response based on user's profile
    
    const files = [];
    
    if (req.user.profile.avatar) {
      files.push({
        type: 'avatar',
        url: req.user.profile.avatar,
        uploadedAt: req.user.updatedAt,
        size: 'unknown'
      });
    }

    res.json({
      success: true,
      data: {
        files: type ? files.filter(f => f.type === type) : files,
        pagination: {
          currentPage: parseInt(page),
          totalPages: 1,
          totalFiles: files.length,
          hasNextPage: false,
          hasPrevPage: false
        }
      }
    });

  } catch (error) {
    console.error('Get my files error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching files'
    });
  }
});

// Error handling middleware for multer
router.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({
        success: false,
        message: 'File too large. Maximum size is 5MB.'
      });
    } else if (error.code === 'LIMIT_FILE_COUNT') {
      return res.status(400).json({
        success: false,
        message: 'Too many files. Maximum is 5 files per request.'
      });
    } else if (error.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({
        success: false,
        message: 'Unexpected file field.'
      });
    }
  }
  
  if (error.message.includes('Invalid file type')) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }

  next(error);
});

module.exports = router;