const express = require('express');
const { auth, optionalAuth } = require('../middleware/auth');
const {
  validateEventCreation,
  validateEventUpdate,
  validatePagination,
  validateEventQuery,
  validateObjectId
} = require('../middleware/validation');
const Event = require('../models/Event');
const User = require('../models/User');
const Transaction = require('../models/Transaction');
const curvegridService = require('../services/curvegrid');

const router = express.Router();

/**
 * @route   POST /api/v1/events
 * @desc    Create a new event
 * @access  Private
 */
router.post('/', auth, validateEventCreation, async (req, res) => {
  try {
    const eventData = {
      ...req.body,
      creator: req.user._id
    };

    // Create event in database first
    const event = new Event(eventData);
    await event.save();

    // Create event on blockchain via Curvegrid
    const blockchainResult = await curvegridService.createEvent({
      title: event.title,
      description: event.description,
      imageUri: event.media.coverImage,
      startTime: event.details.startTime,
      endTime: event.details.endTime,
      ticketPrice: event.ticketing.price,
      maxAttendees: event.ticketing.maxAttendees,
      isPublic: event.settings.isPublic,
      venue: event.details.venue.name || '',
      tags: event.tags
    });

    if (blockchainResult.success) {
      // Update event with blockchain data
      event.blockchain.transactionHash = blockchainResult.data.transaction_hash;
      event.blockchain.blockNumber = blockchainResult.data.block_number;
      
      // The eventId and ticketContract will be updated via webhook
      await event.save();

      // Create transaction record
      const transaction = new Transaction({
        user: req.user._id,
        event: event._id,
        type: 'event_creation',
        blockchain: {
          transactionHash: blockchainResult.data.transaction_hash,
          blockNumber: blockchainResult.data.block_number || 0,
          network: process.env.CURVEGRID_NETWORK || 'base-testnet'
        },
        amount: {
          value: '0',
          currency: 'ETH'
        },
        status: 'pending',
        metadata: {
          description: `Event creation: ${event.title}`
        }
      });

      await transaction.save();
    }

    // Update user stats
    req.user.stats.eventsCreated += 1;
    await req.user.save();

    // Populate creator info
    await event.populate('creator', 'profile.firstName profile.lastName profile.avatar');

    res.status(201).json({
      success: true,
      message: 'Event created successfully',
      data: {
        event,
        blockchain: blockchainResult.success ? {
          transactionHash: blockchainResult.data.transaction_hash,
          pending: true
        } : null
      }
    });

  } catch (error) {
    console.error('Create event error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error creating event'
    });
  }
});

/**
 * @route   GET /api/v1/events
 * @desc    Get events with filtering and pagination
 * @access  Public
 */
router.get('/', optionalAuth, validatePagination, validateEventQuery, async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      category,
      startDate,
      endDate,
      minPrice,
      maxPrice,
      search,
      creator,
      status = 'published',
      upcoming = false
    } = req.query;

    // Build query
    const query = {
      status,
      'settings.isPublic': true
    };

    if (category) {
      query.categories = category;
    }

    if (startDate || endDate) {
      query['details.startTime'] = {};
      if (startDate) query['details.startTime'].$gte = new Date(startDate);
      if (endDate) query['details.startTime'].$lte = new Date(endDate);
    }

    if (upcoming) {
      query['details.startTime'] = { $gt: new Date() };
    }

    if (minPrice !== undefined || maxPrice !== undefined) {
      query['ticketing.price'] = {};
      if (minPrice !== undefined) query['ticketing.price'].$gte = parseFloat(minPrice);
      if (maxPrice !== undefined) query['ticketing.price'].$lte = parseFloat(maxPrice);
    }

    if (creator) {
      query.creator = creator;
    }

    if (search) {
      query.$or = [
        { title: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
        { tags: { $in: [new RegExp(search, 'i')] } },
        { 'details.venue.name': { $regex: search, $options: 'i' } }
      ];
    }

    const skip = (page - 1) * limit;

    // Execute query
    const [events, total] = await Promise.all([
      Event.find(query)
        .populate('creator', 'profile.firstName profile.lastName profile.avatar')
        .sort({ 'details.startTime': 1 })
        .skip(skip)
        .limit(parseInt(limit)),
      Event.countDocuments(query)
    ]);

    const totalPages = Math.ceil(total / limit);

    res.json({
      success: true,
      data: {
        events,
        pagination: {
          currentPage: parseInt(page),
          totalPages,
          totalEvents: total,
          hasNextPage: page < totalPages,
          hasPrevPage: page > 1
        }
      }
    });

  } catch (error) {
    console.error('Get events error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching events'
    });
  }
});

/**
 * @route   GET /api/v1/events/featured
 * @desc    Get featured/trending events
 * @access  Public
 */
router.get('/featured', async (req, res) => {
  try {
    const { limit = 10 } = req.query;

    // Get upcoming events sorted by views and favorites
    const events = await Event.find({
      status: 'published',
      'settings.isPublic': true,
      'details.startTime': { $gt: new Date() }
    })
    .populate('creator', 'profile.firstName profile.lastName profile.avatar')
    .sort({ 
      'analytics.views': -1, 
      'analytics.favorites': -1,
      'ticketing.totalSold': -1 
    })
    .limit(parseInt(limit));

    res.json({
      success: true,
      data: { events }
    });

  } catch (error) {
    console.error('Get featured events error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching featured events'
    });
  }
});

/**
 * @route   GET /api/v1/events/categories
 * @desc    Get event categories with counts
 * @access  Public
 */
router.get('/categories', async (req, res) => {
  try {
    const categories = await Event.aggregate([
      {
        $match: {
          status: 'published',
          'settings.isPublic': true,
          'details.startTime': { $gt: new Date() }
        }
      },
      { $unwind: '$categories' },
      {
        $group: {
          _id: '$categories',
          count: { $sum: 1 }
        }
      },
      { $sort: { count: -1 } }
    ]);

    res.json({
      success: true,
      data: { categories }
    });

  } catch (error) {
    console.error('Get categories error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching categories'
    });
  }
});

/**
 * @route   GET /api/v1/events/:eventId
 * @desc    Get single event details
 * @access  Public
 */
router.get('/:eventId', optionalAuth, validateObjectId('eventId'), async (req, res) => {
  try {
    const event = await Event.findById(req.params.eventId)
      .populate('creator', 'profile.firstName profile.lastName profile.avatar stats')
      .populate('attendees.user', 'profile.firstName profile.lastName profile.avatar');

    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found'
      });
    }

    // Check if user can view private event
    if (!event.settings.isPublic && 
        (!req.user || (event.creator._id.toString() !== req.user._id.toString() && req.user.role !== 'admin'))) {
      return res.status(403).json({
        success: false,
        message: 'This event is private'
      });
    }

    // Increment view count (if not creator)
    if (!req.user || event.creator._id.toString() !== req.user._id.toString()) {
      event.analytics.views += 1;
      await event.save();
    }

    // Check if user is attending
    let isAttending = false;
    let userTicket = null;
    if (req.user) {
      const attendee = event.attendees.find(a => a.user._id.toString() === req.user._id.toString());
      if (attendee) {
        isAttending = true;
        userTicket = attendee;
      }
    }

    res.json({
      success: true,
      data: {
        event,
        userInfo: req.user ? {
          isAttending,
          isCreator: req.user._id.toString() === event.creator._id.toString(),
          ticket: userTicket
        } : null
      }
    });

  } catch (error) {
    console.error('Get event error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching event'
    });
  }
});

/**
 * @route   PUT /api/v1/events/:eventId
 * @desc    Update event
 * @access  Private (Creator only)
 */
router.put('/:eventId', auth, validateObjectId('eventId'), validateEventUpdate, async (req, res) => {
  try {
    const event = await Event.findById(req.params.eventId);

    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found'
      });
    }

    // Check ownership
    if (event.creator.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update this event'
      });
    }

    // Update allowed fields
    const allowedUpdates = [
      'title', 'description', 'details', 'media', 'categories', 
      'tags', 'settings', 'ticketing'
    ];

    allowedUpdates.forEach(field => {
      if (req.body[field] !== undefined) {
        if (field === 'details' || field === 'media' || field === 'settings' || field === 'ticketing') {
          event[field] = { ...event[field].toObject(), ...req.body[field] };
        } else {
          event[field] = req.body[field];
        }
      }
    });

    await event.save();
    await event.populate('creator', 'profile.firstName profile.lastName profile.avatar');

    res.json({
      success: true,
      message: 'Event updated successfully',
      data: { event }
    });

  } catch (error) {
    console.error('Update event error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error updating event'
    });
  }
});

/**
 * @route   DELETE /api/v1/events/:eventId
 * @desc    Cancel/Delete event
 * @access  Private (Creator only)
 */
router.delete('/:eventId', auth, validateObjectId('eventId'), async (req, res) => {
  try {
    const event = await Event.findById(req.params.eventId);

    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found'
      });
    }

    // Check ownership
    if (event.creator.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to delete this event'
      });
    }

    // Check if event has attendees
    if (event.attendees.length > 0) {
      // Cancel instead of delete
      event.status = 'cancelled';
      await event.save();

      // TODO: Handle refunds if refundable
      
      res.json({
        success: true,
        message: 'Event cancelled successfully',
        data: { event }
      });
    } else {
      // Safe to delete
      await Event.findByIdAndDelete(req.params.eventId);
      
      res.json({
        success: true,
        message: 'Event deleted successfully'
      });
    }

  } catch (error) {
    console.error('Delete event error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error deleting event'
    });
  }
});

/**
 * @route   POST /api/v1/events/:eventId/favorite
 * @desc    Add/remove event from favorites
 * @access  Private
 */
router.post('/:eventId/favorite', auth, validateObjectId('eventId'), async (req, res) => {
  try {
    const event = await Event.findById(req.params.eventId);

    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found'
      });
    }

    // This would typically be stored in a separate favorites collection
    // For now, we'll just increment the favorites count
    event.analytics.favorites += 1;
    await event.save();

    res.json({
      success: true,
      message: 'Event favorited successfully',
      data: {
        favorites: event.analytics.favorites
      }
    });

  } catch (error) {
    console.error('Favorite event error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error favoriting event'
    });
  }
});

/**
 * @route   GET /api/v1/events/:eventId/attendees
 * @desc    Get event attendees
 * @access  Private (Creator only)
 */
router.get('/:eventId/attendees', auth, validateObjectId('eventId'), async (req, res) => {
  try {
    const event = await Event.findById(req.params.eventId)
      .populate('attendees.user', 'profile.firstName profile.lastName profile.avatar email');

    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found'
      });
    }

    // Check ownership
    if (event.creator.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to view attendees'
      });
    }

    res.json({
      success: true,
      data: {
        attendees: event.attendees,
        totalAttendees: event.attendees.length,
        checkedIn: event.attendees.filter(a => a.status === 'checked-in').length
      }
    });

  } catch (error) {
    console.error('Get attendees error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching attendees'
    });
  }
});

module.exports = router;