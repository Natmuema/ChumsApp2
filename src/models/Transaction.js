const mongoose = require('mongoose');

const transactionSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  event: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Event',
    default: null
  },
  type: {
    type: String,
    enum: [
      'ticket_purchase',
      'ticket_refund',
      'poap_mint',
      'early_bird_reward',
      'referral_reward',
      'loyalty_reward',
      'custom_reward',
      'badge_mint'
    ],
    required: true
  },
  blockchain: {
    transactionHash: {
      type: String,
      required: true,
      unique: true
    },
    blockNumber: {
      type: Number,
      required: true
    },
    blockHash: String,
    gasUsed: Number,
    gasPrice: String,
    contractAddress: String,
    tokenId: String,
    network: {
      type: String,
      enum: ['base-mainnet', 'base-testnet', 'ethereum-mainnet', 'ethereum-goerli'],
      default: 'base-testnet'
    }
  },
  amount: {
    value: {
      type: String, // Store as string to handle large numbers
      default: '0'
    },
    currency: {
      type: String,
      enum: ['ETH', 'USDC', 'MATIC', 'TOKENS'],
      default: 'ETH'
    },
    usdValue: {
      type: Number,
      default: 0
    }
  },
  status: {
    type: String,
    enum: ['pending', 'confirmed', 'failed', 'reverted'],
    default: 'pending'
  },
  metadata: {
    ticketId: String,
    badgeId: String,
    poapId: String,
    referralCode: String,
    description: String,
    additionalData: mongoose.Schema.Types.Mixed
  },
  curvegrid: {
    requestId: String,
    operationId: String,
    webhookReceived: {
      type: Boolean,
      default: false
    },
    webhookData: mongoose.Schema.Types.Mixed
  },
  confirmations: {
    type: Number,
    default: 0
  },
  confirmedAt: Date,
  failureReason: String
}, {
  timestamps: true
});

// Indexes
transactionSchema.index({ user: 1 });
transactionSchema.index({ event: 1 });
transactionSchema.index({ type: 1 });
transactionSchema.index({ 'blockchain.transactionHash': 1 });
transactionSchema.index({ status: 1 });
transactionSchema.index({ createdAt: -1 });
transactionSchema.index({ 'blockchain.network': 1 });

// Virtual for explorer URL
transactionSchema.virtual('explorerUrl').get(function() {
  const baseUrls = {
    'base-mainnet': 'https://basescan.org/tx/',
    'base-testnet': 'https://goerli.basescan.org/tx/',
    'ethereum-mainnet': 'https://etherscan.io/tx/',
    'ethereum-goerli': 'https://goerli.etherscan.io/tx/'
  };
  
  const baseUrl = baseUrls[this.blockchain.network] || baseUrls['base-testnet'];
  return `${baseUrl}${this.blockchain.transactionHash}`;
});

// Method to update status
transactionSchema.methods.updateStatus = function(status, confirmations = 0, failureReason = null) {
  this.status = status;
  this.confirmations = confirmations;
  
  if (status === 'confirmed' && !this.confirmedAt) {
    this.confirmedAt = new Date();
  }
  
  if (failureReason) {
    this.failureReason = failureReason;
  }
  
  return this.save();
};

// Static method to find user transactions
transactionSchema.statics.findUserTransactions = function(userId, limit = 50) {
  return this.find({ user: userId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .populate('event', 'title media.coverImage details.startTime')
    .populate('user', 'profile.firstName profile.lastName profile.avatar');
};

// Static method to find event transactions
transactionSchema.statics.findEventTransactions = function(eventId, limit = 100) {
  return this.find({ event: eventId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .populate('user', 'profile.firstName profile.lastName profile.avatar');
};

// Static method to get transaction statistics
transactionSchema.statics.getStats = async function(filters = {}) {
  const pipeline = [
    { $match: filters },
    {
      $group: {
        _id: '$type',
        count: { $sum: 1 },
        totalValue: { $sum: { $toDouble: '$amount.value' } },
        avgValue: { $avg: { $toDouble: '$amount.value' } }
      }
    }
  ];
  
  return this.aggregate(pipeline);
};

// Static method to find pending transactions
transactionSchema.statics.findPending = function() {
  return this.find({ status: 'pending' })
    .sort({ createdAt: 1 });
};

module.exports = mongoose.model('Transaction', transactionSchema);