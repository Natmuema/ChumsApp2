const express = require('express');
const { auth } = require('../middleware/auth');
const { validateObjectId } = require('../middleware/validation');
const curvegridService = require('../services/curvegrid');
const User = require('../models/User');
const Event = require('../models/Event');
const Transaction = require('../models/Transaction');

const router = express.Router();

/**
 * @route   GET /api/v1/blockchain/user-stats/:address
 * @desc    Get user's blockchain statistics
 * @access  Private
 */
router.get('/user-stats/:address', auth, async (req, res) => {
  try {
    const { address } = req.params;

    // Verify user owns this wallet or is admin
    if (req.user.walletAddress?.toLowerCase() !== address.toLowerCase() && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    // Get stats from blockchain
    const statsResult = await curvegridService.getUserStats(address);
    const poapResult = await curvegridService.getUserPOAPs(address);
    const earlyBirdResult = await curvegridService.isEligibleForEarlyBird(address);

    if (!statsResult.success) {
      return res.status(500).json({
        success: false,
        message: 'Failed to fetch blockchain stats',
        error: statsResult.error
      });
    }

    // Get user's transactions from database
    const transactions = await Transaction.findUserTransactions(req.user._id, 20);

    res.json({
      success: true,
      data: {
        blockchainStats: statsResult.data,
        poaps: poapResult.success ? poapResult.data : [],
        isEligibleForEarlyBird: earlyBirdResult.success ? earlyBirdResult.data : false,
        transactions: transactions
      }
    });

  } catch (error) {
    console.error('Get user stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching user stats'
    });
  }
});

/**
 * @route   GET /api/v1/blockchain/user-tickets/:address
 * @desc    Get user's NFT tickets
 * @access  Private
 */
router.get('/user-tickets/:address', auth, async (req, res) => {
  try {
    const { address } = req.params;

    // Verify user owns this wallet or is admin
    if (req.user.walletAddress?.toLowerCase() !== address.toLowerCase() && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    // Get user's events with tickets
    const userEvents = await Event.find({
      'attendees.user': req.user._id
    }).populate('creator', 'profile.firstName profile.lastName');

    const ticketPromises = userEvents.map(async (event) => {
      if (event.blockchain.ticketContract) {
        const result = await curvegridService.getUserTickets(address, event.blockchain.ticketContract);
        return {
          event: event.getSummary(),
          tickets: result.success ? result.data : []
        };
      }
      return {
        event: event.getSummary(),
        tickets: []
      };
    });

    const ticketData = await Promise.all(ticketPromises);

    res.json({
      success: true,
      data: ticketData
    });

  } catch (error) {
    console.error('Get user tickets error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching user tickets'
    });
  }
});

/**
 * @route   POST /api/v1/blockchain/claim-early-bird
 * @desc    Claim early bird reward
 * @access  Private
 */
router.post('/claim-early-bird', auth, async (req, res) => {
  try {
    if (!req.user.walletAddress) {
      return res.status(400).json({
        success: false,
        message: 'Wallet address required'
      });
    }

    // Check eligibility first
    const eligibilityResult = await curvegridService.isEligibleForEarlyBird(req.user.walletAddress);
    
    if (!eligibilityResult.success || !eligibilityResult.data) {
      return res.status(400).json({
        success: false,
        message: 'Not eligible for early bird reward'
      });
    }

    // Claim the reward
    const claimResult = await curvegridService.claimEarlyBirdReward(req.user.walletAddress);

    if (!claimResult.success) {
      return res.status(500).json({
        success: false,
        message: 'Failed to claim early bird reward',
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
        currency: 'TOKENS'
      },
      status: 'pending',
      metadata: {
        description: 'Early bird reward for first 10 users'
      }
    });

    await transaction.save();

    // Update user stats
    req.user.stats.isEarlyBird = true;
    await req.user.save();

    res.json({
      success: true,
      message: 'Early bird reward claimed successfully',
      data: {
        transactionHash: claimResult.data.transaction_hash,
        transaction: transaction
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
 * @route   GET /api/v1/blockchain/transaction/:hash
 * @desc    Get transaction status
 * @access  Private
 */
router.get('/transaction/:hash', auth, async (req, res) => {
  try {
    const { hash } = req.params;

    // Get transaction from database
    const dbTransaction = await Transaction.findOne({
      'blockchain.transactionHash': hash
    }).populate('user', 'profile.firstName profile.lastName').populate('event', 'title');

    if (!dbTransaction) {
      return res.status(404).json({
        success: false,
        message: 'Transaction not found'
      });
    }

    // Verify user owns this transaction or is admin
    if (dbTransaction.user._id.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    // Get latest status from blockchain
    const blockchainResult = await curvegridService.getTransactionStatus(hash);

    if (blockchainResult.success) {
      // Update transaction status if changed
      const blockchainStatus = blockchainResult.data.status;
      if (blockchainStatus !== dbTransaction.status) {
        await dbTransaction.updateStatus(
          blockchainStatus,
          blockchainResult.data.confirmations,
          blockchainResult.data.failure_reason
        );
      }
    }

    res.json({
      success: true,
      data: {
        transaction: dbTransaction,
        blockchain: blockchainResult.success ? blockchainResult.data : null
      }
    });

  } catch (error) {
    console.error('Get transaction error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching transaction'
    });
  }
});

/**
 * @route   GET /api/v1/blockchain/gas-price
 * @desc    Get current gas price
 * @access  Public
 */
router.get('/gas-price', async (req, res) => {
  try {
    const result = await curvegridService.getGasPrice();

    if (!result.success) {
      return res.status(500).json({
        success: false,
        message: 'Failed to fetch gas price',
        error: result.error
      });
    }

    res.json({
      success: true,
      data: result.data
    });

  } catch (error) {
    console.error('Get gas price error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching gas price'
    });
  }
});

/**
 * @route   POST /api/v1/blockchain/estimate-gas
 * @desc    Estimate gas for a transaction
 * @access  Private
 */
router.post('/estimate-gas', auth, async (req, res) => {
  try {
    const { contractAddress, methodName, args = [], value = '0' } = req.body;

    if (!contractAddress || !methodName) {
      return res.status(400).json({
        success: false,
        message: 'Contract address and method name are required'
      });
    }

    const result = await curvegridService.estimateGas(contractAddress, methodName, args, value);

    if (!result.success) {
      return res.status(500).json({
        success: false,
        message: 'Failed to estimate gas',
        error: result.error
      });
    }

    res.json({
      success: true,
      data: result.data
    });

  } catch (error) {
    console.error('Estimate gas error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error estimating gas'
    });
  }
});

/**
 * @route   GET /api/v1/blockchain/events/:contractAddress
 * @desc    Get contract events
 * @access  Private
 */
router.get('/events/:contractAddress', auth, async (req, res) => {
  try {
    const { contractAddress } = req.params;
    const { eventName, fromBlock = 'latest', toBlock = 'latest' } = req.query;

    const result = await curvegridService.getContractEvents(
      contractAddress,
      eventName,
      fromBlock,
      toBlock
    );

    if (!result.success) {
      return res.status(500).json({
        success: false,
        message: 'Failed to fetch contract events',
        error: result.error
      });
    }

    res.json({
      success: true,
      data: result.data
    });

  } catch (error) {
    console.error('Get contract events error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching contract events'
    });
  }
});

/**
 * @route   POST /api/v1/blockchain/webhook
 * @desc    Handle Curvegrid webhooks
 * @access  Public (but should be secured with webhook signature verification)
 */
router.post('/webhook', async (req, res) => {
  try {
    const webhookData = req.body;
    
    // In production, verify webhook signature here
    // const signature = req.headers['x-curvegrid-signature'];
    // if (!verifyWebhookSignature(signature, req.body)) {
    //   return res.status(401).json({ success: false, message: 'Invalid signature' });
    // }

    console.log('Received webhook:', webhookData);

    // Process webhook based on event type
    if (webhookData.event_name && webhookData.transaction_hash) {
      // Find and update transaction
      const transaction = await Transaction.findOne({
        'blockchain.transactionHash': webhookData.transaction_hash
      });

      if (transaction) {
        transaction.curvegrid.webhookReceived = true;
        transaction.curvegrid.webhookData = webhookData;
        
        // Update status based on webhook data
        if (webhookData.status) {
          await transaction.updateStatus(
            webhookData.status,
            webhookData.confirmations || 0,
            webhookData.failure_reason
          );
        }

        // Emit socket event for real-time updates
        const io = req.app.get('io');
        if (io && transaction.user) {
          io.to(`user-${transaction.user}`).emit('transaction-update', {
            transactionHash: webhookData.transaction_hash,
            status: webhookData.status,
            confirmations: webhookData.confirmations
          });
        }
      }
    }

    res.json({ success: true, message: 'Webhook processed' });

  } catch (error) {
    console.error('Webhook processing error:', error);
    res.status(500).json({
      success: false,
      message: 'Error processing webhook'
    });
  }
});

module.exports = router;