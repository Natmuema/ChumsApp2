const jwt = require('jsonwebtoken');
const User = require('../models/User');

// Verify JWT token
const auth = async (req, res, next) => {
  try {
    const token = req.header('Authorization')?.replace('Bearer ', '');
    
    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Access denied. No token provided.'
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).select('-password');
    
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid token. User not found.'
      });
    }

    if (user.status !== 'active') {
      return res.status(401).json({
        success: false,
        message: 'Account is inactive or banned.'
      });
    }

    req.user = user;
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({
        success: false,
        message: 'Invalid token.'
      });
    } else if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        message: 'Token expired.'
      });
    }
    
    res.status(500).json({
      success: false,
      message: 'Server error during authentication.'
    });
  }
};

// Optional authentication (doesn't fail if no token)
const optionalAuth = async (req, res, next) => {
  try {
    const token = req.header('Authorization')?.replace('Bearer ', '');
    
    if (token) {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(decoded.id).select('-password');
      
      if (user && user.status === 'active') {
        req.user = user;
      }
    }
    
    next();
  } catch (error) {
    // Continue without authentication
    next();
  }
};

// Admin role check
const admin = (req, res, next) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Access denied. Admin role required.'
    });
  }
  next();
};

// Moderator or admin role check
const moderator = (req, res, next) => {
  if (!['admin', 'moderator'].includes(req.user.role)) {
    return res.status(403).json({
      success: false,
      message: 'Access denied. Moderator role required.'
    });
  }
  next();
};

// Check if user owns the resource
const ownerOrAdmin = (resourceUserField = 'user') => {
  return (req, res, next) => {
    const resourceUserId = req.resource?.[resourceUserField] || req.params.userId;
    
    if (req.user.role === 'admin' || 
        req.user._id.toString() === resourceUserId.toString()) {
      return next();
    }
    
    res.status(403).json({
      success: false,
      message: 'Access denied. You can only access your own resources.'
    });
  };
};

// Wallet authentication for Web3 users
const walletAuth = async (req, res, next) => {
  try {
    const { walletAddress, signature, message } = req.body;
    
    if (!walletAddress || !signature || !message) {
      return res.status(400).json({
        success: false,
        message: 'Wallet address, signature, and message are required.'
      });
    }
    
    // Find user by wallet address
    const user = await User.findByWallet(walletAddress);
    
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found for this wallet address.'
      });
    }
    
    // Verify signature (simplified - in production, implement proper signature verification)
    // This would typically use ethers.js or web3.js to verify the signature
    // For now, we'll skip verification and trust the frontend
    
    req.user = user;
    next();
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Server error during wallet authentication.'
    });
  }
};

// Generate JWT token
const generateToken = (userId) => {
  return jwt.sign(
    { id: userId },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
};

// Generate wallet nonce for signature verification
const generateNonce = () => {
  return Math.floor(Math.random() * 1000000).toString();
};

module.exports = {
  auth,
  optionalAuth,
  admin,
  moderator,
  ownerOrAdmin,
  walletAuth,
  generateToken,
  generateNonce
};