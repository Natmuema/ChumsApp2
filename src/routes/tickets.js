const express = require('express');
const { auth } = require('../middleware/auth');
const { validateTicketPurchase, validateObjectId } = require('../middleware/validation');
const Event = require('../models/Event');
const Transaction = require('../models/Transaction');
const curvegridService = require('../services/curvegrid');

const router = express.Router();

/**
 * @route   POST /api/v1/tickets/purchase/:eventId
 * @desc    Purchase tickets for an event
 * @access  Private
 */
router.post('/purchase/:eventId', auth, validateObjectId('eventId'), validateTicketPurchase, async (req, res) => {
  try {
    const { quantity = 1 } = req.body;
    const eventId = req.params.eventId;

    if (!req.user.walletAddress) {
      return res.status(400).json({
        success: false,
        message: 'Wallet address required to purchase tickets'
      });
    }

    // Get event
    const event = await Event.findById(eventId);
    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found'
      });
    }

    // Check if event is active and tickets are available
    if (event.status !== 'published') {
      return res.status(400).json({
        success: false,
        message: 'Event is not available for ticket purchase'
      });
    }

    if (!event.settings.isPublic && event.creator.toString() !== req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        message: 'This is a private event'
      });
    }

    if (new Date() > new Date(event.details.startTime)) {
      return res.status(400).json({
        success: false,
        message: 'Event has already started'
      });
    }

    if (new Date() > new Date(event.ticketing.salesEnd)) {
      return res.status(400).json({
        success: false,
        message: 'Ticket sales have ended'
      });
    }

    // Check availability
    const availableTickets = event.ticketing.maxAttendees - event.ticketing.totalSold;
    if (availableTickets < quantity) {
      return res.status(400).json({
        success: false,
        message: `Only ${availableTickets} tickets available`
      });
    }

    // Check user's existing tickets
    const userAttendee = event.attendees.find(a => a.user.toString() === req.user._id.toString());
    const userTicketCount = userAttendee ? 1 : 0; // Simplified - in reality, count all user tickets

    if (userTicketCount + quantity > event.settings.maxTicketsPerUser) {
      return res.status(400).json({
        success: false,
        message: `Cannot purchase more than ${event.settings.maxTicketsPerUser} tickets per user`
      });
    }

    // Generate token URI for the NFT ticket
    const tokenUri = `https://api.lumaclone.com/tickets/${eventId}/${req.user._id}/${Date.now()}`;

    // Purchase ticket via blockchain
    let blockchainResult = null;
    if (event.blockchain.eventId && event.ticketing.price > 0) {
      blockchainResult = await curvegridService.purchaseTicket(
        event.blockchain.eventId,
        tokenUri,
        event.ticketing.price
      );

      if (!blockchainResult.success) {
        return res.status(500).json({
          success: false,
          message: 'Failed to purchase ticket on blockchain',
          error: blockchainResult.error
        });
      }
    }

    // Add user to attendees
    if (!userAttendee) {
      event.attendees.push({
        user: req.user._id,
        ticketId: blockchainResult?.data?.token_id || `offline-${Date.now()}`,
        purchaseDate: new Date(),
        status: 'registered'
      });
    }

    event.ticketing.totalSold += quantity;
    await event.save();

    // Create transaction record
    const transaction = new Transaction({
      user: req.user._id,
      event: event._id,
      type: 'ticket_purchase',
      blockchain: blockchainResult ? {
        transactionHash: blockchainResult.data.transaction_hash,
        blockNumber: blockchainResult.data.block_number || 0,
        network: process.env.CURVEGRID_NETWORK || 'base-testnet'
      } : {
        transactionHash: `offline-${Date.now()}`,
        blockNumber: 0,
        network: 'offline'
      },
      amount: {
        value: (event.ticketing.price * quantity).toString(),
        currency: event.ticketing.currency,
        usdValue: 0 // TODO: Calculate USD value
      },
      status: blockchainResult ? 'pending' : 'confirmed',
      metadata: {
        ticketId: blockchainResult?.data?.token_id || `offline-${Date.now()}`,
        quantity: quantity,
        description: `Ticket purchase for ${event.title}`
      }
    });

    await transaction.save();

    // Update user stats
    req.user.stats.ticketsPurchased += quantity;
    await req.user.save();

    // Emit socket event for real-time updates
    const io = req.app.get('io');
    if (io) {
      io.to(`event-${eventId}`).emit('ticket-purchased', {
        eventId,
        totalSold: event.ticketing.totalSold,
        availableTickets: event.ticketing.maxAttendees - event.ticketing.totalSold
      });
    }

    res.status(201).json({
      success: true,
      message: 'Ticket purchased successfully',
      data: {
        transaction,
        event: {
          _id: event._id,
          title: event.title,
          totalSold: event.ticketing.totalSold,
          availableTickets: event.ticketing.maxAttendees - event.ticketing.totalSold
        },
        blockchain: blockchainResult ? {
          transactionHash: blockchainResult.data.transaction_hash,
          pending: true
        } : null
      }
    });

  } catch (error) {
    console.error('Purchase ticket error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error purchasing ticket'
    });
  }
});

/**
 * @route   POST /api/v1/tickets/refund/:eventId
 * @desc    Refund a ticket
 * @access  Private
 */
router.post('/refund/:eventId', auth, validateObjectId('eventId'), async (req, res) => {
  try {
    const eventId = req.params.eventId;

    // Get event
    const event = await Event.findById(eventId);
    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found'
      });
    }

    // Check if user has a ticket
    const attendeeIndex = event.attendees.findIndex(a => a.user.toString() === req.user._id.toString());
    if (attendeeIndex === -1) {
      return res.status(400).json({
        success: false,
        message: 'You do not have a ticket for this event'
      });
    }

    const attendee = event.attendees[attendeeIndex];

    // Check if refunds are allowed
    if (!event.ticketing.refundable) {
      return res.status(400).json({
        success: false,
        message: 'Tickets for this event are not refundable'
      });
    }

    // Check refund deadline
    if (event.ticketing.refundDeadline && new Date() > new Date(event.ticketing.refundDeadline)) {
      return res.status(400).json({
        success: false,
        message: 'Refund deadline has passed'
      });
    }

    // Check if ticket was already used
    if (attendee.status === 'checked-in') {
      return res.status(400).json({
        success: false,
        message: 'Cannot refund a ticket that has been used'
      });
    }

    // Process refund on blockchain if applicable
    let blockchainResult = null;
    if (event.blockchain.ticketContract && attendee.ticketId && !attendee.ticketId.startsWith('offline-')) {
      // This would call the refundTicket function on the NFT contract
      // For now, we'll skip the actual blockchain call
      console.log('Would process blockchain refund for ticket:', attendee.ticketId);
    }

    // Remove attendee from event
    event.attendees.splice(attendeeIndex, 1);
    event.ticketing.totalSold -= 1;
    await event.save();

    // Create refund transaction record
    const transaction = new Transaction({
      user: req.user._id,
      event: event._id,
      type: 'ticket_refund',
      blockchain: {
        transactionHash: blockchainResult?.data?.transaction_hash || `refund-${Date.now()}`,
        blockNumber: blockchainResult?.data?.block_number || 0,
        network: process.env.CURVEGRID_NETWORK || 'base-testnet'
      },
      amount: {
        value: event.ticketing.price.toString(),
        currency: event.ticketing.currency
      },
      status: blockchainResult ? 'pending' : 'confirmed',
      metadata: {
        ticketId: attendee.ticketId,
        description: `Ticket refund for ${event.title}`
      }
    });

    await transaction.save();

    // Update user stats
    req.user.stats.ticketsPurchased -= 1;
    await req.user.save();

    // Emit socket event
    const io = req.app.get('io');
    if (io) {
      io.to(`event-${eventId}`).emit('ticket-refunded', {
        eventId,
        totalSold: event.ticketing.totalSold,
        availableTickets: event.ticketing.maxAttendees - event.ticketing.totalSold
      });
    }

    res.json({
      success: true,
      message: 'Ticket refunded successfully',
      data: {
        transaction,
        refundAmount: event.ticketing.price,
        currency: event.ticketing.currency
      }
    });

  } catch (error) {
    console.error('Refund ticket error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error processing refund'
    });
  }
});

/**
 * @route   POST /api/v1/tickets/transfer/:eventId
 * @desc    Transfer ticket to another user
 * @access  Private
 */
router.post('/transfer/:eventId', auth, validateObjectId('eventId'), async (req, res) => {
  try {
    const { recipientAddress, recipientEmail } = req.body;
    const eventId = req.params.eventId;

    if (!recipientAddress && !recipientEmail) {
      return res.status(400).json({
        success: false,
        message: 'Recipient wallet address or email is required'
      });
    }

    // Get event
    const event = await Event.findById(eventId);
    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found'
      });
    }

    // Check if transfers are allowed
    if (!event.ticketing.transferable) {
      return res.status(400).json({
        success: false,
        message: 'Tickets for this event are not transferable'
      });
    }

    // Check if user has a ticket
    const attendeeIndex = event.attendees.findIndex(a => a.user.toString() === req.user._id.toString());
    if (attendeeIndex === -1) {
      return res.status(400).json({
        success: false,
        message: 'You do not have a ticket for this event'
      });
    }

    const attendee = event.attendees[attendeeIndex];

    // Find recipient user
    let recipient = null;
    if (recipientAddress) {
      recipient = await User.findByWallet(recipientAddress);
    } else if (recipientEmail) {
      recipient = await User.findOne({ email: recipientEmail });
    }

    if (!recipient) {
      return res.status(404).json({
        success: false,
        message: 'Recipient user not found'
      });
    }

    // Check if recipient already has a ticket
    const recipientAttendee = event.attendees.find(a => a.user.toString() === recipient._id.toString());
    if (recipientAttendee) {
      return res.status(400).json({
        success: false,
        message: 'Recipient already has a ticket for this event'
      });
    }

    // Transfer on blockchain if applicable
    let blockchainResult = null;
    if (event.blockchain.ticketContract && attendee.ticketId && !attendee.ticketId.startsWith('offline-')) {
      // This would call the transfer function on the NFT contract
      // For now, we'll skip the actual blockchain call
      console.log('Would process blockchain transfer for ticket:', attendee.ticketId);
    }

    // Update attendee record
    attendee.user = recipient._id;
    await event.save();

    // Create transfer transaction record
    const transaction = new Transaction({
      user: req.user._id,
      event: event._id,
      type: 'ticket_transfer',
      blockchain: {
        transactionHash: blockchainResult?.data?.transaction_hash || `transfer-${Date.now()}`,
        blockNumber: blockchainResult?.data?.block_number || 0,
        network: process.env.CURVEGRID_NETWORK || 'base-testnet'
      },
      amount: {
        value: '0',
        currency: event.ticketing.currency
      },
      status: blockchainResult ? 'pending' : 'confirmed',
      metadata: {
        ticketId: attendee.ticketId,
        recipientAddress: recipient.walletAddress,
        recipientEmail: recipient.email,
        description: `Ticket transfer for ${event.title}`
      }
    });

    await transaction.save();

    res.json({
      success: true,
      message: 'Ticket transferred successfully',
      data: {
        transaction,
        recipient: {
          email: recipient.email,
          walletAddress: recipient.walletAddress,
          name: recipient.fullName
        }
      }
    });

  } catch (error) {
    console.error('Transfer ticket error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error transferring ticket'
    });
  }
});

/**
 * @route   GET /api/v1/tickets/my-tickets
 * @desc    Get current user's tickets
 * @access  Private
 */
router.get('/my-tickets', auth, async (req, res) => {
  try {
    const { status, upcoming = false } = req.query;

    // Build query for events where user is an attendee
    const query = {
      'attendees.user': req.user._id
    };

    if (status) {
      query.status = status;
    }

    if (upcoming) {
      query['details.startTime'] = { $gt: new Date() };
    }

    const events = await Event.find(query)
      .populate('creator', 'profile.firstName profile.lastName profile.avatar')
      .sort({ 'details.startTime': 1 });

    // Extract user's ticket info for each event
    const tickets = events.map(event => {
      const attendee = event.attendees.find(a => a.user.toString() === req.user._id.toString());
      return {
        event: event.getSummary(),
        ticket: attendee,
        canRefund: event.ticketing.refundable && 
                  event.ticketing.refundDeadline && 
                  new Date() < new Date(event.ticketing.refundDeadline) &&
                  attendee.status === 'registered',
        canTransfer: event.ticketing.transferable && attendee.status === 'registered'
      };
    });

    res.json({
      success: true,
      data: {
        tickets,
        totalTickets: tickets.length
      }
    });

  } catch (error) {
    console.error('Get my tickets error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching tickets'
    });
  }
});

/**
 * @route   GET /api/v1/tickets/:eventId/:ticketId
 * @desc    Get ticket details
 * @access  Private
 */
router.get('/:eventId/:ticketId', auth, validateObjectId('eventId'), async (req, res) => {
  try {
    const { eventId, ticketId } = req.params;

    const event = await Event.findById(eventId)
      .populate('creator', 'profile.firstName profile.lastName profile.avatar')
      .populate('attendees.user', 'profile.firstName profile.lastName profile.avatar');

    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found'
      });
    }

    const attendee = event.attendees.find(a => a.ticketId === ticketId);
    if (!attendee) {
      return res.status(404).json({
        success: false,
        message: 'Ticket not found'
      });
    }

    // Check if user owns this ticket or is event creator
    if (attendee.user._id.toString() !== req.user._id.toString() && 
        event.creator._id.toString() !== req.user._id.toString() &&
        req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    res.json({
      success: true,
      data: {
        event: event.getSummary(),
        ticket: attendee,
        qrCode: `https://api.lumaclone.com/tickets/verify/${eventId}/${ticketId}` // QR code for check-in
      }
    });

  } catch (error) {
    console.error('Get ticket details error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching ticket details'
    });
  }
});

module.exports = router;