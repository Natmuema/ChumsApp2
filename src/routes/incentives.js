const express = require('express');
const { auth } = require('../middleware/auth');
const { validateObjectId } = require('../middleware/validation');
const User = require('../models/User');
const Transaction = require('../models/Transaction');
const curvegridService = require('../services/curvegrid');

const router = express.Router();

/**
 * @route   GET /api/v1/incentives/my-rewards
 * @desc    Get current user's rewards and badges
 * @access  Private
 */
router.get('/my-rewards', auth, async (req, res) => {
  try {
    // Get user's blockchain stats if wallet connected
    let blockchainStats = null;
    if (req.user.walletAddress) {
      const statsResult = await curvegridService.getUserStats(req.user.walletAddress);
      if (statsResult.success) {
        blockchainStats = statsResult.data;
      }
    }

    // Get user's reward transactions
    const rewardTransactions = await Transaction.find({
      user: req.user._id,
      type: { 
        $in: ['early_bird_reward', 'referral_reward', 'loyalty_reward', 'custom_reward', 'badge_mint'] 
      }
    }).sort({ createdAt: -1 }).limit(50);

    // Calculate total rewards
    const totalRewards = rewardTransactions.reduce((sum, tx) => {
      if (tx.status === 'confirmed' && tx.amount.currency === 'TOKENS') {
        return sum + parseFloat(tx.amount.value);
      }
      return sum;
    }, 0);

    res.json({
      success: true,
      data: {
        user: {
          stats: req.user.stats,
          blockchain: req.user.blockchain,
          referral: req.user.referral
        },
        blockchainStats,
        totalRewards,
        recentTransactions: rewardTransactions.slice(0, 10),
        badges: req.user.blockchain.badges,
        referrals: {
          code: req.user.referral.referralCode,
          count: req.user.stats.referralCount,
          link: `${process.env.FRONTEND_URL}/register?ref=${req.user.referral.referralCode}`
        }
      }
    });

  } catch (error) {
    console.error('Get my rewards error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching rewards'
    });
  }
});

/**
 * @route   POST /api/v1/incentives/claim-early-bird
 * @desc    Claim early bird reward
 * @access  Private
 */
router.post('/claim-early-bird', auth, async (req, res) => {
  try {
    if (!req.user.walletAddress) {
      return res.status(400).json({
        success: false,
        message: 'Wallet connection required to claim rewards'
      });
    }

    // Check if already claimed
    if (req.user.stats.isEarlyBird) {
      return res.status(400).json({
        success: false,
        message: 'Early bird reward already claimed'
      });
    }

    // Check blockchain eligibility
    const eligibilityResult = await curvegridService.isEligibleForEarlyBird(req.user.walletAddress);
    
    if (!eligibilityResult.success || !eligibilityResult.data) {
      return res.status(400).json({
        success: false,
        message: 'Not eligible for early bird reward or limit reached'
      });
    }

    // Claim on blockchain
    const claimResult = await curvegridService.claimEarlyBirdReward(req.user.walletAddress);

    if (!claimResult.success) {
      return res.status(500).json({
        success: false,
        message: 'Failed to claim early bird reward on blockchain',
        error: claimResult.error
      });
    }

    // Create transaction record
    const transaction = new Transaction({
      user: req.user._id,
      type: 'early_bird_reward',
      blockchain: {
        transactionHash: claimResult.data.transaction_hash,
        blockNumber: claimResult.data.block_number || 0,
        network: process.env.CURVEGRID_NETWORK || 'base-testnet'
      },
      amount: {
        value: '100', // 100 tokens
        currency: 'TOKENS',
        usdValue: 0 // TODO: Calculate USD value
      },
      status: 'pending',
      metadata: {
        description: 'Early bird reward for being one of the first 10 users'
      }
    });

    await transaction.save();

    // Update user stats
    req.user.stats.isEarlyBird = true;
    req.user.blockchain.totalRewards += 100;
    await req.user.save();

    res.json({
      success: true,
      message: 'Early bird reward claimed successfully!',
      data: {
        transaction,
        reward: {
          amount: 100,
          currency: 'TOKENS',
          description: 'Early bird reward'
        }
      }
    });

  } catch (error) {
    console.error('Claim early bird error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error claiming early bird reward'
    });
  }
});

/**
 * @route   POST /api/v1/incentives/register-referral
 * @desc    Register a referral (called when a user signs up with referral code)
 * @access  Private
 */
router.post('/register-referral', auth, async (req, res) => {
  try {
    const { referredUserId } = req.body;

    if (!referredUserId) {
      return res.status(400).json({
        success: false,
        message: 'Referred user ID is required'
      });
    }

    // Get referred user
    const referredUser = await User.findById(referredUserId);
    if (!referredUser) {
      return res.status(404).json({
        success: false,
        message: 'Referred user not found'
      });
    }

    // Check if referral already exists
    if (referredUser.referral.referredBy) {
      return res.status(400).json({
        success: false,
        message: 'User already has a referrer'
      });
    }

    // Check if both users have wallets for blockchain rewards
    if (!req.user.walletAddress || !referredUser.walletAddress) {
      // Handle off-chain referral
      referredUser.referral.referredBy = req.user._id;
      req.user.referral.referrals.push(referredUser._id);
      req.user.stats.referralCount += 1;
      
      await referredUser.save();
      await req.user.save();

      return res.json({
        success: true,
        message: 'Referral registered (off-chain)',
        data: {
          referralCount: req.user.stats.referralCount
        }
      });
    }

    // Register referral on blockchain
    const referralResult = await curvegridService.registerReferral(
      referredUser.walletAddress,
      req.user.walletAddress
    );

    if (!referralResult.success) {
      return res.status(500).json({
        success: false,
        message: 'Failed to register referral on blockchain',
        error: referralResult.error
      });
    }

    // Update database
    referredUser.referral.referredBy = req.user._id;
    req.user.referral.referrals.push(referredUser._id);
    req.user.stats.referralCount += 1;
    
    await referredUser.save();
    await req.user.save();

    // Create transaction record for referral reward
    const transaction = new Transaction({
      user: req.user._id,
      type: 'referral_reward',
      blockchain: {
        transactionHash: referralResult.data.transaction_hash,
        blockNumber: referralResult.data.block_number || 0,
        network: process.env.CURVEGRID_NETWORK || 'base-testnet'
      },
      amount: {
        value: '50', // 50 tokens
        currency: 'TOKENS'
      },
      status: 'pending',
      metadata: {
        description: `Referral reward for inviting ${referredUser.profile.firstName}`,
        referredUserId: referredUser._id.toString()
      }
    });

    await transaction.save();

    res.json({
      success: true,
      message: 'Referral registered and reward claimed!',
      data: {
        transaction,
        referralCount: req.user.stats.referralCount,
        reward: {
          amount: 50,
          currency: 'TOKENS',
          description: 'Referral reward'
        }
      }
    });

  } catch (error) {
    console.error('Register referral error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error registering referral'
    });
  }
});

/**
 * @route   GET /api/v1/incentives/leaderboard
 * @desc    Get rewards leaderboard
 * @access  Public
 */
router.get('/leaderboard', async (req, res) => {
  try {
    const { type = 'rewards', limit = 50 } = req.query;

    let sortField;
    switch (type) {
      case 'referrals':
        sortField = 'stats.referralCount';
        break;
      case 'events':
        sortField = 'stats.eventsCreated';
        break;
      case 'attendance':
        sortField = 'stats.eventsAttended';
        break;
      default:
        sortField = 'blockchain.totalRewards';
    }

    const users = await User.find({
      status: 'active',
      [sortField]: { $gt: 0 }
    })
    .select('profile blockchain.totalRewards stats createdAt')
    .sort({ [sortField]: -1 })
    .limit(parseInt(limit));

    const leaderboard = users.map((user, index) => ({
      rank: index + 1,
      user: {
        name: user.fullName,
        avatar: user.profile.avatar,
        joinDate: user.createdAt
      },
      value: type === 'rewards' ? user.blockchain.totalRewards : user.stats[type === 'referrals' ? 'referralCount' : type === 'events' ? 'eventsCreated' : 'eventsAttended'],
      badges: user.blockchain.badges.length
    }));

    res.json({
      success: true,
      data: {
        leaderboard,
        type,
        totalUsers: users.length
      }
    });

  } catch (error) {
    console.error('Get leaderboard error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching leaderboard'
    });
  }
});

/**
 * @route   GET /api/v1/incentives/badges
 * @desc    Get available badges and user's badges
 * @access  Private
 */
router.get('/badges', auth, async (req, res) => {
  try {
    // Define all available badges
    const availableBadges = [
      {
        type: 'EarlyBird',
        name: 'Early Bird',
        description: 'One of the first 10 users to join',
        image: 'https://api.lumaclone.com/badges/early-bird.png',
        rarity: 'legendary'
      },
      {
        type: 'Referrer',
        name: 'Referrer',
        description: 'Successfully referred your first user',
        image: 'https://api.lumaclone.com/badges/referrer.png',
        rarity: 'common'
      },
      {
        type: 'SuperFan',
        name: 'Super Fan',
        description: 'Attended 10+ events or made 5+ referrals',
        image: 'https://api.lumaclone.com/badges/super-fan.png',
        rarity: 'rare'
      },
      {
        type: 'EventCreator',
        name: 'Event Creator',
        description: 'Created your first event',
        image: 'https://api.lumaclone.com/badges/event-creator.png',
        rarity: 'uncommon'
      },
      {
        type: 'Loyal',
        name: 'Loyal Attendee',
        description: 'Attended 5+ events',
        image: 'https://api.lumaclone.com/badges/loyal.png',
        rarity: 'uncommon'
      }
    ];

    // Get user's badges with details
    const userBadges = req.user.blockchain.badges.map(badge => {
      const badgeInfo = availableBadges.find(b => b.type === badge.badgeType);
      return {
        ...badge,
        ...badgeInfo
      };
    });

    // Calculate progress towards badges
    const progress = {
      earlyBird: req.user.stats.isEarlyBird ? 100 : 0,
      referrer: req.user.stats.referralCount >= 1 ? 100 : (req.user.stats.referralCount / 1) * 100,
      superFan: Math.min(100, Math.max(
        (req.user.stats.eventsAttended / 10) * 100,
        (req.user.stats.referralCount / 5) * 100
      )),
      eventCreator: req.user.stats.eventsCreated >= 1 ? 100 : (req.user.stats.eventsCreated / 1) * 100,
      loyal: Math.min(100, (req.user.stats.eventsAttended / 5) * 100)
    };

    res.json({
      success: true,
      data: {
        availableBadges,
        userBadges,
        progress,
        totalBadges: userBadges.length
      }
    });

  } catch (error) {
    console.error('Get badges error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching badges'
    });
  }
});

/**
 * @route   GET /api/v1/incentives/stats
 * @desc    Get platform incentive statistics
 * @access  Public
 */
router.get('/stats', async (req, res) => {
  try {
    // Get overall platform stats
    const [
      totalUsers,
      earlyBirds,
      totalReferrals,
      totalRewards,
      totalBadges
    ] = await Promise.all([
      User.countDocuments({ status: 'active' }),
      User.countDocuments({ 'stats.isEarlyBird': true }),
      User.countDocuments({ 'stats.referralCount': { $gt: 0 } }),
      Transaction.aggregate([
        {
          $match: {
            type: { $in: ['early_bird_reward', 'referral_reward', 'loyalty_reward', 'custom_reward'] },
            status: 'confirmed',
            'amount.currency': 'TOKENS'
          }
        },
        {
          $group: {
            _id: null,
            total: { $sum: { $toDouble: '$amount.value' } }
          }
        }
      ]),
      User.aggregate([
        {
          $group: {
            _id: null,
            total: { $sum: { $size: '$blockchain.badges' } }
          }
        }
      ])
    ]);

    res.json({
      success: true,
      data: {
        platform: {
          totalUsers,
          earlyBirds,
          totalReferrals,
          totalRewards: totalRewards[0]?.total || 0,
          totalBadges: totalBadges[0]?.total || 0
        },
        rewards: {
          earlyBirdReward: 100,
          referralReward: 50,
          loyaltyReward: 25,
          earlyBirdLimit: 10,
          earlyBirdClaimed: earlyBirds
        }
      }
    });

  } catch (error) {
    console.error('Get incentive stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching incentive statistics'
    });
  }
});

/**
 * @route   POST /api/v1/incentives/custom-reward
 * @desc    Distribute custom reward (admin only)
 * @access  Private (Admin)
 */
router.post('/custom-reward', auth, async (req, res) => {
  try {
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Admin access required'
      });
    }

    const { userId, amount, currency = 'TOKENS', description } = req.body;

    if (!userId || !amount || !description) {
      return res.status(400).json({
        success: false,
        message: 'User ID, amount, and description are required'
      });
    }

    const targetUser = await User.findById(userId);
    if (!targetUser) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Create transaction record
    const transaction = new Transaction({
      user: targetUser._id,
      type: 'custom_reward',
      blockchain: {
        transactionHash: `admin-reward-${Date.now()}`,
        blockNumber: 0,
        network: 'admin'
      },
      amount: {
        value: amount.toString(),
        currency
      },
      status: 'confirmed',
      metadata: {
        description,
        adminId: req.user._id.toString()
      }
    });

    await transaction.save();

    // Update user rewards
    if (currency === 'TOKENS') {
      targetUser.blockchain.totalRewards += parseFloat(amount);
      await targetUser.save();
    }

    res.json({
      success: true,
      message: 'Custom reward distributed successfully',
      data: {
        transaction,
        recipient: {
          name: targetUser.fullName,
          email: targetUser.email
        }
      }
    });

  } catch (error) {
    console.error('Custom reward error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error distributing custom reward'
    });
  }
});

module.exports = router;