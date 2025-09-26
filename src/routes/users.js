const express = require('express');
const { auth, admin } = require('../middleware/auth');
const { validateObjectId, validatePagination } = require('../middleware/validation');
const User = require('../models/User');
const Event = require('../models/Event');
const Transaction = require('../models/Transaction');

const router = express.Router();

/**
 * @route   GET /api/v1/users/profile
 * @desc    Get current user's profile
 * @access  Private
 */
router.get('/profile', auth, async (req, res) => {
  try {
    // Get user's events and transactions
    const [createdEvents, attendedEvents, transactions] = await Promise.all([
      Event.find({ creator: req.user._id })
        .select('title status details.startTime media.coverImage ticketing.totalSold')
        .sort({ createdAt: -1 })
        .limit(10),
      Event.find({ 'attendees.user': req.user._id })
        .select('title status details.startTime media.coverImage')
        .sort({ 'details.startTime': -1 })
        .limit(10),
      Transaction.findUserTransactions(req.user._id, 10)
    ]);

    res.json({
      success: true,
      data: {
        user: req.user.toJSON(),
        createdEvents,
        attendedEvents,
        recentTransactions: transactions,
        summary: {
          eventsCreated: req.user.stats.eventsCreated,
          eventsAttended: req.user.stats.eventsAttended,
          ticketsPurchased: req.user.stats.ticketsPurchased,
          totalRewards: req.user.blockchain.totalRewards,
          referralCount: req.user.stats.referralCount,
          badgeCount: req.user.blockchain.badges.length
        }
      }
    });

  } catch (error) {
    console.error('Get profile error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching profile'
    });
  }
});

/**
 * @route   PUT /api/v1/users/profile
 * @desc    Update user profile
 * @access  Private
 */
router.put('/profile', auth, async (req, res) => {
  try {
    const allowedUpdates = [
      'profile.firstName',
      'profile.lastName',
      'profile.bio',
      'profile.location',
      'profile.website',
      'profile.twitter',
      'profile.linkedin',
      'preferences.emailNotifications',
      'preferences.eventReminders',
      'preferences.marketingEmails',
      'preferences.theme'
    ];

    const updates = {};
    
    // Process nested updates
    Object.keys(req.body).forEach(key => {
      if (key === 'profile' && typeof req.body[key] === 'object') {
        Object.keys(req.body[key]).forEach(subKey => {
          const fullKey = `profile.${subKey}`;
          if (allowedUpdates.includes(fullKey)) {
            updates[fullKey] = req.body[key][subKey];
          }
        });
      } else if (key === 'preferences' && typeof req.body[key] === 'object') {
        Object.keys(req.body[key]).forEach(subKey => {
          const fullKey = `preferences.${subKey}`;
          if (allowedUpdates.includes(fullKey)) {
            updates[fullKey] = req.body[key][subKey];
          }
        });
      } else if (allowedUpdates.includes(key)) {
        updates[key] = req.body[key];
      }
    });

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No valid fields to update'
      });
    }

    const user = await User.findByIdAndUpdate(
      req.user._id,
      { $set: updates },
      { new: true, runValidators: true }
    );

    res.json({
      success: true,
      message: 'Profile updated successfully',
      data: {
        user: user.toJSON()
      }
    });

  } catch (error) {
    console.error('Update profile error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error updating profile'
    });
  }
});

/**
 * @route   GET /api/v1/users/:userId/public
 * @desc    Get user's public profile
 * @access  Public
 */
router.get('/:userId/public', validateObjectId('userId'), async (req, res) => {
  try {
    const user = await User.findById(req.params.userId)
      .select('profile stats blockchain.totalRewards blockchain.badges createdAt');

    if (!user || user.status !== 'active') {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Get user's public events
    const publicEvents = await Event.find({
      creator: user._id,
      status: 'published',
      'settings.isPublic': true
    })
    .select('title description media.coverImage details.startTime details.venue ticketing.price categories')
    .sort({ 'details.startTime': -1 })
    .limit(10);

    res.json({
      success: true,
      data: {
        user: user.getPublicProfile(),
        publicEvents,
        eventCount: publicEvents.length
      }
    });

  } catch (error) {
    console.error('Get public profile error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching public profile'
    });
  }
});

/**
 * @route   GET /api/v1/users/search
 * @desc    Search users
 * @access  Private
 */
router.get('/search', auth, validatePagination, async (req, res) => {
  try {
    const { q, page = 1, limit = 20 } = req.query;

    if (!q || q.trim().length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Search query must be at least 2 characters'
      });
    }

    const searchQuery = {
      status: 'active',
      $or: [
        { 'profile.firstName': { $regex: q, $options: 'i' } },
        { 'profile.lastName': { $regex: q, $options: 'i' } },
        { email: { $regex: q, $options: 'i' } }
      ]
    };

    const skip = (page - 1) * limit;

    const [users, total] = await Promise.all([
      User.find(searchQuery)
        .select('profile stats blockchain.totalRewards createdAt')
        .sort({ 'stats.eventsCreated': -1, 'blockchain.totalRewards': -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      User.countDocuments(searchQuery)
    ]);

    const totalPages = Math.ceil(total / limit);

    res.json({
      success: true,
      data: {
        users: users.map(user => user.getPublicProfile()),
        pagination: {
          currentPage: parseInt(page),
          totalPages,
          totalUsers: total,
          hasNextPage: page < totalPages,
          hasPrevPage: page > 1
        }
      }
    });

  } catch (error) {
    console.error('Search users error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error searching users'
    });
  }
});

/**
 * @route   POST /api/v1/users/follow/:userId
 * @desc    Follow/unfollow a user
 * @access  Private
 */
router.post('/follow/:userId', auth, validateObjectId('userId'), async (req, res) => {
  try {
    const targetUserId = req.params.userId;

    if (targetUserId === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        message: 'You cannot follow yourself'
      });
    }

    const targetUser = await User.findById(targetUserId);
    if (!targetUser || targetUser.status !== 'active') {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // This would typically be implemented with a separate follows collection
    // For now, we'll just return success
    res.json({
      success: true,
      message: 'Follow functionality would be implemented here',
      data: {
        targetUser: targetUser.getPublicProfile(),
        following: true
      }
    });

  } catch (error) {
    console.error('Follow user error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error following user'
    });
  }
});

/**
 * @route   GET /api/v1/users/analytics
 * @desc    Get user analytics (own profile)
 * @access  Private
 */
router.get('/analytics', auth, async (req, res) => {
  try {
    const { timeframe = '30d' } = req.query;

    let startDate;
    switch (timeframe) {
      case '7d':
        startDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        break;
      case '30d':
        startDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
        break;
      case '90d':
        startDate = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
        break;
      case '1y':
        startDate = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
        break;
      default:
        startDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    }

    // Get analytics data
    const [
      eventStats,
      transactionStats,
      recentActivity
    ] = await Promise.all([
      Event.aggregate([
        {
          $match: {
            creator: req.user._id,
            createdAt: { $gte: startDate }
          }
        },
        {
          $group: {
            _id: null,
            totalEvents: { $sum: 1 },
            totalTicketsSold: { $sum: '$ticketing.totalSold' },
            totalViews: { $sum: '$analytics.views' },
            avgTicketPrice: { $avg: '$ticketing.price' }
          }
        }
      ]),
      Transaction.aggregate([
        {
          $match: {
            user: req.user._id,
            createdAt: { $gte: startDate }
          }
        },
        {
          $group: {
            _id: '$type',
            count: { $sum: 1 },
            totalValue: { $sum: { $toDouble: '$amount.value' } }
          }
        }
      ]),
      Transaction.find({
        user: req.user._id,
        createdAt: { $gte: startDate }
      })
      .sort({ createdAt: -1 })
      .limit(10)
      .populate('event', 'title')
    ]);

    const stats = eventStats[0] || {
      totalEvents: 0,
      totalTicketsSold: 0,
      totalViews: 0,
      avgTicketPrice: 0
    };

    res.json({
      success: true,
      data: {
        timeframe,
        eventStats: stats,
        transactionStats,
        recentActivity,
        growth: {
          eventsCreated: req.user.stats.eventsCreated,
          eventsAttended: req.user.stats.eventsAttended,
          totalRewards: req.user.blockchain.totalRewards,
          referrals: req.user.stats.referralCount
        }
      }
    });

  } catch (error) {
    console.error('Get analytics error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching analytics'
    });
  }
});

/**
 * @route   DELETE /api/v1/users/account
 * @desc    Delete user account
 * @access  Private
 */
router.delete('/account', auth, async (req, res) => {
  try {
    const { confirmPassword } = req.body;

    // Verify password if user has one
    if (req.user.password) {
      if (!confirmPassword) {
        return res.status(400).json({
          success: false,
          message: 'Password confirmation required'
        });
      }

      const isPasswordValid = await req.user.comparePassword(confirmPassword);
      if (!isPasswordValid) {
        return res.status(401).json({
          success: false,
          message: 'Invalid password'
        });
      }
    }

    // Check if user has active events
    const activeEvents = await Event.countDocuments({
      creator: req.user._id,
      status: 'published',
      'details.startTime': { $gt: new Date() }
    });

    if (activeEvents > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete account with ${activeEvents} active events. Please cancel or complete them first.`
      });
    }

    // Soft delete - change status to inactive
    req.user.status = 'inactive';
    req.user.email = `deleted_${Date.now()}_${req.user.email}`;
    req.user.walletAddress = undefined;
    await req.user.save();

    res.json({
      success: true,
      message: 'Account deleted successfully'
    });

  } catch (error) {
    console.error('Delete account error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error deleting account'
    });
  }
});

/**
 * @route   GET /api/v1/users (Admin only)
 * @desc    Get all users with filtering
 * @access  Private (Admin)
 */
router.get('/', auth, admin, validatePagination, async (req, res) => {
  try {
    const {
      page = 1,
      limit = 50,
      status,
      role,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc'
    } = req.query;

    // Build query
    const query = {};
    
    if (status) query.status = status;
    if (role) query.role = role;
    
    if (search) {
      query.$or = [
        { 'profile.firstName': { $regex: search, $options: 'i' } },
        { 'profile.lastName': { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } }
      ];
    }

    const skip = (page - 1) * limit;
    const sort = { [sortBy]: sortOrder === 'desc' ? -1 : 1 };

    const [users, total] = await Promise.all([
      User.find(query)
        .select('-password -verification')
        .sort(sort)
        .skip(skip)
        .limit(parseInt(limit)),
      User.countDocuments(query)
    ]);

    const totalPages = Math.ceil(total / limit);

    res.json({
      success: true,
      data: {
        users,
        pagination: {
          currentPage: parseInt(page),
          totalPages,
          totalUsers: total,
          hasNextPage: page < totalPages,
          hasPrevPage: page > 1
        }
      }
    });

  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching users'
    });
  }
});

/**
 * @route   PUT /api/v1/users/:userId/status (Admin only)
 * @desc    Update user status
 * @access  Private (Admin)
 */
router.put('/:userId/status', auth, admin, validateObjectId('userId'), async (req, res) => {
  try {
    const { status } = req.body;

    if (!['active', 'inactive', 'banned'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid status. Must be active, inactive, or banned'
      });
    }

    const user = await User.findByIdAndUpdate(
      req.params.userId,
      { status },
      { new: true }
    ).select('-password -verification');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.json({
      success: true,
      message: `User status updated to ${status}`,
      data: { user }
    });

  } catch (error) {
    console.error('Update user status error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error updating user status'
    });
  }
});

module.exports = router;