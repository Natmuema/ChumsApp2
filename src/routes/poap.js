const express = require('express');
const { auth } = require('../middleware/auth');
const { validateObjectId } = require('../middleware/validation');
const Event = require('../models/Event');
const Transaction = require('../models/Transaction');
const curvegridService = require('../services/curvegrid');
const QRCode = require('qrcode');

const router = express.Router();

/**
 * @route   POST /api/v1/poap/mint/:eventId
 * @desc    Mint POAP for event attendance
 * @access  Private (Event Creator)
 */
router.post('/mint/:eventId', auth, validateObjectId('eventId'), async (req, res) => {
  try {
    const { attendeeIds } = req.body; // Array of user IDs to mint POAPs for
    const eventId = req.params.eventId;

    if (!attendeeIds || !Array.isArray(attendeeIds) || attendeeIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Attendee IDs array is required'
      });
    }

    // Get event
    const event = await Event.findById(eventId).populate('attendees.user');
    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found'
      });
    }

    // Check if user is event creator or admin
    if (event.creator.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Only event creator can mint POAPs'
      });
    }

    // Check if event has ended (POAPs typically minted after event)
    if (new Date() < new Date(event.details.endTime)) {
      return res.status(400).json({
        success: false,
        message: 'POAPs can only be minted after the event has ended'
      });
    }

    const results = [];
    const errors = [];

    // Process each attendee
    for (const attendeeId of attendeeIds) {
      try {
        const attendee = event.attendees.find(a => 
          a.user._id.toString() === attendeeId && 
          a.status === 'checked-in' // Only mint for checked-in attendees
        );

        if (!attendee) {
          errors.push({
            attendeeId,
            error: 'Attendee not found or not checked in'
          });
          continue;
        }

        // Check if POAP already minted
        if (attendee.poapMinted) {
          errors.push({
            attendeeId,
            error: 'POAP already minted for this attendee'
          });
          continue;
        }

        const user = attendee.user;
        if (!user.walletAddress) {
          errors.push({
            attendeeId,
            error: 'User does not have a connected wallet'
          });
          continue;
        }

        // Generate POAP metadata
        const tokenUri = `https://api.lumaclone.com/poap/${eventId}/${attendeeId}/${Date.now()}`;

        // Mint POAP on blockchain
        const mintResult = await curvegridService.mintPOAP(
          user.walletAddress,
          event.blockchain.eventId || eventId,
          event.title,
          event.details.venue.name || 'Virtual Event',
          tokenUri
        );

        if (!mintResult.success) {
          errors.push({
            attendeeId,
            error: `Blockchain minting failed: ${mintResult.error}`
          });
          continue;
        }

        // Create transaction record
        const transaction = new Transaction({
          user: user._id,
          event: event._id,
          type: 'poap_mint',
          blockchain: {
            transactionHash: mintResult.data.transaction_hash,
            blockNumber: mintResult.data.block_number || 0,
            network: process.env.CURVEGRID_NETWORK || 'base-testnet'
          },
          amount: {
            value: '0',
            currency: 'ETH'
          },
          status: 'pending',
          metadata: {
            poapId: mintResult.data.token_id || `poap-${Date.now()}`,
            description: `POAP for attending ${event.title}`,
            tokenUri
          }
        });

        await transaction.save();

        // Update attendee record
        attendee.poapMinted = true;

        // Update user stats
        user.stats.poapCount += 1;
        await user.save();

        results.push({
          attendeeId,
          transactionHash: mintResult.data.transaction_hash,
          tokenId: mintResult.data.token_id,
          user: {
            name: user.fullName,
            email: user.email,
            walletAddress: user.walletAddress
          }
        });

      } catch (error) {
        console.error(`Error minting POAP for attendee ${attendeeId}:`, error);
        errors.push({
          attendeeId,
          error: error.message
        });
      }
    }

    // Update event POAP count
    event.poap.minted += results.length;
    await event.save();

    res.json({
      success: true,
      message: `Successfully minted ${results.length} POAPs`,
      data: {
        successful: results,
        errors,
        totalMinted: results.length,
        totalErrors: errors.length
      }
    });

  } catch (error) {
    console.error('Mint POAP error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error minting POAPs'
    });
  }
});

/**
 * @route   POST /api/v1/poap/verify-attendance/:eventId
 * @desc    Verify attendance and mint POAP via QR code
 * @access  Private
 */
router.post('/verify-attendance/:eventId', auth, validateObjectId('eventId'), async (req, res) => {
  try {
    const { signature, message } = req.body;
    const eventId = req.params.eventId;

    if (!req.user.walletAddress) {
      return res.status(400).json({
        success: false,
        message: 'Wallet connection required for POAP verification'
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

    // Check if user is registered for the event
    const attendee = event.attendees.find(a => a.user.toString() === req.user._id.toString());
    if (!attendee) {
      return res.status(400).json({
        success: false,
        message: 'You are not registered for this event'
      });
    }

    // Check if POAP already minted
    if (attendee.poapMinted) {
      return res.status(400).json({
        success: false,
        message: 'POAP already minted for this event'
      });
    }

    // Check if event is currently happening or has ended
    const now = new Date();
    if (now < new Date(event.details.startTime)) {
      return res.status(400).json({
        success: false,
        message: 'Event has not started yet'
      });
    }

    // Verify attendance signature (simplified - in production, implement proper verification)
    // This would typically verify a QR code signature from an event organizer device

    // Generate POAP metadata
    const tokenUri = `https://api.lumaclone.com/poap/${eventId}/${req.user._id}/${Date.now()}`;

    // Mint POAP on blockchain
    const mintResult = await curvegridService.verifyAttendance(
      req.user.walletAddress,
      event.blockchain.eventId || eventId,
      event.title,
      event.details.venue.name || 'Virtual Event',
      tokenUri,
      signature || '0x'
    );

    if (!mintResult.success) {
      return res.status(500).json({
        success: false,
        message: 'Failed to mint POAP on blockchain',
        error: mintResult.error
      });
    }

    // Create transaction record
    const transaction = new Transaction({
      user: req.user._id,
      event: event._id,
      type: 'poap_mint',
      blockchain: {
        transactionHash: mintResult.data.transaction_hash || mintResult.data,
        blockNumber: 0,
        network: process.env.CURVEGRID_NETWORK || 'base-testnet'
      },
      amount: {
        value: '0',
        currency: 'ETH'
      },
      status: 'pending',
      metadata: {
        poapId: `verified-${Date.now()}`,
        description: `POAP for attending ${event.title}`,
        tokenUri,
        verified: true
      }
    });

    await transaction.save();

    // Update attendee record
    attendee.poapMinted = true;
    attendee.status = 'checked-in';
    attendee.checkInTime = new Date();

    // Update event stats
    event.poap.minted += 1;
    await event.save();

    // Update user stats
    req.user.stats.poapCount += 1;
    req.user.stats.eventsAttended += 1;
    await req.user.save();

    res.json({
      success: true,
      message: 'Attendance verified and POAP minted successfully!',
      data: {
        transaction,
        poap: {
          eventTitle: event.title,
          tokenUri,
          mintedAt: new Date()
        }
      }
    });

  } catch (error) {
    console.error('Verify attendance error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error verifying attendance'
    });
  }
});

/**
 * @route   GET /api/v1/poap/my-poaps
 * @desc    Get current user's POAPs
 * @access  Private
 */
router.get('/my-poaps', auth, async (req, res) => {
  try {
    if (!req.user.walletAddress) {
      return res.json({
        success: true,
        data: {
          poaps: [],
          total: 0,
          message: 'Connect your wallet to view POAPs'
        }
      });
    }

    // Get POAPs from blockchain
    const poapResult = await curvegridService.getUserPOAPs(req.user.walletAddress);
    
    let blockchainPoaps = [];
    if (poapResult.success) {
      blockchainPoaps = poapResult.data;
    }

    // Get POAP transactions from database for metadata
    const poapTransactions = await Transaction.find({
      user: req.user._id,
      type: 'poap_mint',
      status: { $in: ['confirmed', 'pending'] }
    })
    .populate('event', 'title media.coverImage details.startTime details.venue')
    .sort({ createdAt: -1 });

    // Combine blockchain and database data
    const poaps = poapTransactions.map(tx => ({
      tokenId: tx.metadata.poapId,
      event: tx.event,
      mintedAt: tx.createdAt,
      transactionHash: tx.blockchain.transactionHash,
      status: tx.status,
      metadata: tx.metadata
    }));

    res.json({
      success: true,
      data: {
        poaps,
        total: poaps.length,
        blockchainPoaps: blockchainPoaps.length
      }
    });

  } catch (error) {
    console.error('Get my POAPs error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching POAPs'
    });
  }
});

/**
 * @route   GET /api/v1/poap/event/:eventId
 * @desc    Get POAP information for an event
 * @access  Public
 */
router.get('/event/:eventId', validateObjectId('eventId'), async (req, res) => {
  try {
    const event = await Event.findById(req.params.eventId)
      .select('title description media poap details blockchain');

    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found'
      });
    }

    // Get POAP statistics
    const poapStats = await Transaction.aggregate([
      {
        $match: {
          event: event._id,
          type: 'poap_mint',
          status: 'confirmed'
        }
      },
      {
        $group: {
          _id: null,
          totalMinted: { $sum: 1 },
          firstMinted: { $min: '$createdAt' },
          lastMinted: { $max: '$createdAt' }
        }
      }
    ]);

    const stats = poapStats[0] || { totalMinted: 0, firstMinted: null, lastMinted: null };

    res.json({
      success: true,
      data: {
        event: {
          _id: event._id,
          title: event.title,
          description: event.description,
          image: event.media.coverImage,
          startTime: event.details.startTime,
          venue: event.details.venue
        },
        poap: {
          ...event.poap,
          statistics: stats
        }
      }
    });

  } catch (error) {
    console.error('Get event POAP error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching event POAP information'
    });
  }
});

/**
 * @route   GET /api/v1/poap/generate-qr/:eventId
 * @desc    Generate QR code for POAP verification
 * @access  Private (Event Creator)
 */
router.get('/generate-qr/:eventId', auth, validateObjectId('eventId'), async (req, res) => {
  try {
    const event = await Event.findById(req.params.eventId);
    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found'
      });
    }

    // Check if user is event creator
    if (event.creator.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Only event creator can generate QR codes'
      });
    }

    // Generate verification URL
    const verificationUrl = `${process.env.FRONTEND_URL}/poap/verify/${req.params.eventId}?creator=${req.user._id}`;

    // Generate QR code
    const qrCodeDataUrl = await QRCode.toDataURL(verificationUrl, {
      width: 300,
      margin: 2,
      color: {
        dark: '#000000',
        light: '#FFFFFF'
      }
    });

    res.json({
      success: true,
      data: {
        qrCode: qrCodeDataUrl,
        verificationUrl,
        instructions: 'Show this QR code to attendees for POAP verification'
      }
    });

  } catch (error) {
    console.error('Generate QR error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error generating QR code'
    });
  }
});

/**
 * @route   POST /api/v1/poap/bulk-checkin/:eventId
 * @desc    Bulk check-in attendees for POAP eligibility
 * @access  Private (Event Creator)
 */
router.post('/bulk-checkin/:eventId', auth, validateObjectId('eventId'), async (req, res) => {
  try {
    const { attendeeIds } = req.body;
    const eventId = req.params.eventId;

    if (!attendeeIds || !Array.isArray(attendeeIds)) {
      return res.status(400).json({
        success: false,
        message: 'Attendee IDs array is required'
      });
    }

    const event = await Event.findById(eventId);
    if (!event) {
      return res.status(404).json({
        success: false,
        message: 'Event not found'
      });
    }

    // Check if user is event creator
    if (event.creator.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Only event creator can check in attendees'
      });
    }

    const results = [];
    const errors = [];

    // Process each attendee
    for (const attendeeId of attendeeIds) {
      const attendee = event.attendees.find(a => a.user.toString() === attendeeId);
      
      if (!attendee) {
        errors.push({
          attendeeId,
          error: 'Attendee not found'
        });
        continue;
      }

      if (attendee.status === 'checked-in') {
        errors.push({
          attendeeId,
          error: 'Already checked in'
        });
        continue;
      }

      attendee.status = 'checked-in';
      attendee.checkInTime = new Date();
      
      results.push({
        attendeeId,
        checkedInAt: attendee.checkInTime
      });
    }

    await event.save();

    res.json({
      success: true,
      message: `Successfully checked in ${results.length} attendees`,
      data: {
        checkedIn: results,
        errors,
        totalCheckedIn: results.length,
        totalErrors: errors.length
      }
    });

  } catch (error) {
    console.error('Bulk check-in error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error checking in attendees'
    });
  }
});

module.exports = router;