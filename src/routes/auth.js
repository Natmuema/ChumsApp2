const express = require('express');
const crypto = require('crypto');
const User = require('../models/User');
const { auth, generateToken, generateNonce } = require('../middleware/auth');
const {
  validateUserRegistration,
  validateUserLogin,
  validateWalletLogin
} = require('../middleware/validation');

const router = express.Router();

/**
 * @route   POST /api/v1/auth/register
 * @desc    Register a new user (email/password or wallet)
 * @access  Public
 */
router.post('/register', validateUserRegistration, async (req, res) => {
  try {
    const { email, password, profile, walletAddress, referralCode } = req.body;

    // Check if user already exists
    let existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'User already exists with this email'
      });
    }

    // Check wallet address if provided
    if (walletAddress) {
      existingUser = await User.findByWallet(walletAddress);
      if (existingUser) {
        return res.status(400).json({
          success: false,
          message: 'User already exists with this wallet address'
        });
      }
    }

    // Validate that either password or wallet is provided
    if (!password && !walletAddress) {
      return res.status(400).json({
        success: false,
        message: 'Either password or wallet address is required'
      });
    }

    // Handle referral
    let referrer = null;
    if (referralCode) {
      referrer = await User.findOne({ 'referral.referralCode': referralCode });
      if (!referrer) {
        return res.status(400).json({
          success: false,
          message: 'Invalid referral code'
        });
      }
    }

    // Create user
    const userData = {
      email,
      profile,
      walletAddress: walletAddress?.toUpperCase(),
      blockchain: {
        walletConnected: !!walletAddress,
        nonce: walletAddress ? generateNonce() : null
      }
    };

    if (password) {
      userData.password = password;
    }

    if (referrer) {
      userData.referral = {
        referredBy: referrer._id
      };
    }

    const user = new User(userData);
    
    // Generate referral code
    user.generateReferralCode();
    
    await user.save();

    // Update referrer
    if (referrer) {
      referrer.referral.referrals.push(user._id);
      referrer.stats.referralCount += 1;
      await referrer.save();
    }

    // Generate JWT token
    const token = generateToken(user._id);

    res.status(201).json({
      success: true,
      message: 'User registered successfully',
      data: {
        user: user.toJSON(),
        token,
        isEarlyBird: false // Will be determined by incentive contract
      }
    });

  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error during registration'
    });
  }
});

/**
 * @route   POST /api/v1/auth/login
 * @desc    Login user with email and password
 * @access  Public
 */
router.post('/login', validateUserLogin, async (req, res) => {
  try {
    const { email, password } = req.body;

    // Find user
    const user = await User.findOne({ email }).select('+password');
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Check password
    const isPasswordValid = await user.comparePassword(password);
    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Check account status
    if (user.status !== 'active') {
      return res.status(401).json({
        success: false,
        message: 'Account is inactive or banned'
      });
    }

    // Generate token
    const token = generateToken(user._id);

    res.json({
      success: true,
      message: 'Login successful',
      data: {
        user: user.toJSON(),
        token
      }
    });

  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error during login'
    });
  }
});

/**
 * @route   POST /api/v1/auth/wallet-nonce
 * @desc    Get nonce for wallet signature
 * @access  Public
 */
router.post('/wallet-nonce', async (req, res) => {
  try {
    const { walletAddress } = req.body;

    if (!walletAddress || !/^0x[a-fA-F0-9]{40}$/.test(walletAddress)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid wallet address'
      });
    }

    // Find or create user
    let user = await User.findByWallet(walletAddress);
    
    if (!user) {
      // Create a temporary user entry for wallet authentication
      user = new User({
        email: `${walletAddress.toLowerCase()}@wallet.temp`,
        walletAddress: walletAddress.toUpperCase(),
        profile: {
          firstName: 'Wallet',
          lastName: 'User'
        },
        blockchain: {
          walletConnected: true,
          nonce: generateNonce()
        }
      });
      
      user.generateReferralCode();
      await user.save();
    } else {
      // Update nonce for existing user
      user.blockchain.nonce = generateNonce();
      await user.save();
    }

    const message = `Please sign this message to authenticate with your wallet.\n\nNonce: ${user.blockchain.nonce}\nTimestamp: ${Date.now()}`;

    res.json({
      success: true,
      data: {
        nonce: user.blockchain.nonce,
        message
      }
    });

  } catch (error) {
    console.error('Wallet nonce error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error generating nonce'
    });
  }
});

/**
 * @route   POST /api/v1/auth/wallet-login
 * @desc    Login with wallet signature
 * @access  Public
 */
router.post('/wallet-login', validateWalletLogin, async (req, res) => {
  try {
    const { walletAddress, signature, message } = req.body;

    // Find user
    const user = await User.findByWallet(walletAddress);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found for this wallet address'
      });
    }

    // In production, verify the signature here using ethers.js
    // For now, we'll skip signature verification
    // const signerAddress = ethers.utils.verifyMessage(message, signature);
    // if (signerAddress.toLowerCase() !== walletAddress.toLowerCase()) {
    //   return res.status(401).json({
    //     success: false,
    //     message: 'Invalid signature'
    //   });
    // }

    // Check account status
    if (user.status !== 'active') {
      return res.status(401).json({
        success: false,
        message: 'Account is inactive or banned'
      });
    }

    // Update wallet connection status
    user.blockchain.walletConnected = true;
    await user.save();

    // Generate token
    const token = generateToken(user._id);

    res.json({
      success: true,
      message: 'Wallet login successful',
      data: {
        user: user.toJSON(),
        token
      }
    });

  } catch (error) {
    console.error('Wallet login error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error during wallet login'
    });
  }
});

/**
 * @route   POST /api/v1/auth/connect-wallet
 * @desc    Connect wallet to existing account
 * @access  Private
 */
router.post('/connect-wallet', auth, async (req, res) => {
  try {
    const { walletAddress, signature, message } = req.body;

    if (!walletAddress || !/^0x[a-fA-F0-9]{40}$/.test(walletAddress)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid wallet address'
      });
    }

    // Check if wallet is already connected to another user
    const existingUser = await User.findByWallet(walletAddress);
    if (existingUser && existingUser._id.toString() !== req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        message: 'Wallet address is already connected to another account'
      });
    }

    // Update user's wallet
    req.user.walletAddress = walletAddress.toUpperCase();
    req.user.blockchain.walletConnected = true;
    req.user.blockchain.nonce = generateNonce();
    await req.user.save();

    res.json({
      success: true,
      message: 'Wallet connected successfully',
      data: {
        user: req.user.toJSON()
      }
    });

  } catch (error) {
    console.error('Connect wallet error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error connecting wallet'
    });
  }
});

/**
 * @route   POST /api/v1/auth/disconnect-wallet
 * @desc    Disconnect wallet from account
 * @access  Private
 */
router.post('/disconnect-wallet', auth, async (req, res) => {
  try {
    // Check if user has password before disconnecting wallet
    if (!req.user.password) {
      return res.status(400).json({
        success: false,
        message: 'Cannot disconnect wallet without setting a password first'
      });
    }

    req.user.walletAddress = undefined;
    req.user.blockchain.walletConnected = false;
    req.user.blockchain.nonce = null;
    await req.user.save();

    res.json({
      success: true,
      message: 'Wallet disconnected successfully',
      data: {
        user: req.user.toJSON()
      }
    });

  } catch (error) {
    console.error('Disconnect wallet error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error disconnecting wallet'
    });
  }
});

/**
 * @route   GET /api/v1/auth/me
 * @desc    Get current user
 * @access  Private
 */
router.get('/me', auth, async (req, res) => {
  try {
    res.json({
      success: true,
      data: {
        user: req.user.toJSON()
      }
    });
  } catch (error) {
    console.error('Get me error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error getting user data'
    });
  }
});

/**
 * @route   POST /api/v1/auth/refresh-token
 * @desc    Refresh JWT token
 * @access  Private
 */
router.post('/refresh-token', auth, async (req, res) => {
  try {
    const token = generateToken(req.user._id);

    res.json({
      success: true,
      message: 'Token refreshed successfully',
      data: {
        token
      }
    });
  } catch (error) {
    console.error('Refresh token error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error refreshing token'
    });
  }
});

/**
 * @route   POST /api/v1/auth/logout
 * @desc    Logout user (client-side token removal)
 * @access  Private
 */
router.post('/logout', auth, async (req, res) => {
  try {
    // In a more sophisticated implementation, you might maintain a blacklist of tokens
    // For now, we'll just return success and let the client remove the token
    
    res.json({
      success: true,
      message: 'Logged out successfully'
    });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error during logout'
    });
  }
});

module.exports = router;