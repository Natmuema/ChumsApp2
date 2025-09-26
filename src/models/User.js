const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true
  },
  password: {
    type: String,
    required: function() {
      return !this.walletAddress; // Password required if no wallet
    },
    minlength: 6
  },
  walletAddress: {
    type: String,
    unique: true,
    sparse: true,
    uppercase: true
  },
  profile: {
    firstName: {
      type: String,
      required: true,
      trim: true
    },
    lastName: {
      type: String,
      required: true,
      trim: true
    },
    bio: {
      type: String,
      maxlength: 500
    },
    avatar: {
      type: String,
      default: null
    },
    location: {
      type: String,
      trim: true
    },
    website: {
      type: String,
      trim: true
    },
    twitter: {
      type: String,
      trim: true
    },
    linkedin: {
      type: String,
      trim: true
    }
  },
  blockchain: {
    walletConnected: {
      type: Boolean,
      default: false
    },
    preferredWallet: {
      type: String,
      enum: ['metamask', 'walletconnect', 'coinbase'],
      default: null
    },
    nonce: {
      type: String,
      default: null
    },
    totalRewards: {
      type: Number,
      default: 0
    },
    badges: [{
      tokenId: Number,
      badgeType: String,
      timestamp: Date,
      metadata: String
    }]
  },
  stats: {
    eventsCreated: {
      type: Number,
      default: 0
    },
    eventsAttended: {
      type: Number,
      default: 0
    },
    ticketsPurchased: {
      type: Number,
      default: 0
    },
    poapCount: {
      type: Number,
      default: 0
    },
    referralCount: {
      type: Number,
      default: 0
    },
    isEarlyBird: {
      type: Boolean,
      default: false
    }
  },
  referral: {
    referredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    referralCode: {
      type: String,
      unique: true,
      sparse: true
    },
    referrals: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    }]
  },
  preferences: {
    emailNotifications: {
      type: Boolean,
      default: true
    },
    eventReminders: {
      type: Boolean,
      default: true
    },
    marketingEmails: {
      type: Boolean,
      default: false
    },
    theme: {
      type: String,
      enum: ['light', 'dark', 'system'],
      default: 'system'
    }
  },
  verification: {
    isEmailVerified: {
      type: Boolean,
      default: false
    },
    emailVerificationToken: String,
    emailVerificationExpires: Date,
    passwordResetToken: String,
    passwordResetExpires: Date
  },
  role: {
    type: String,
    enum: ['user', 'admin', 'moderator'],
    default: 'user'
  },
  status: {
    type: String,
    enum: ['active', 'inactive', 'banned'],
    default: 'active'
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Indexes
userSchema.index({ email: 1 });
userSchema.index({ walletAddress: 1 });
userSchema.index({ 'referral.referralCode': 1 });
userSchema.index({ createdAt: -1 });

// Virtual for full name
userSchema.virtual('fullName').get(function() {
  return `${this.profile.firstName} ${this.profile.lastName}`;
});

// Pre-save middleware to hash password
userSchema.pre('save', async function(next) {
  // Only hash password if it's modified and exists
  if (!this.isModified('password') || !this.password) return next();
  
  try {
    const salt = await bcrypt.genSalt(12);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  } catch (error) {
    next(error);
  }
});

// Method to compare password
userSchema.methods.comparePassword = async function(candidatePassword) {
  if (!this.password) return false;
  return await bcrypt.compare(candidatePassword, this.password);
};

// Method to generate referral code
userSchema.methods.generateReferralCode = function() {
  const code = Math.random().toString(36).substring(2, 8).toUpperCase();
  this.referral.referralCode = code;
  return code;
};

// Method to get user's public profile
userSchema.methods.getPublicProfile = function() {
  return {
    _id: this._id,
    profile: this.profile,
    stats: this.stats,
    blockchain: {
      walletConnected: this.blockchain.walletConnected,
      totalRewards: this.blockchain.totalRewards,
      badges: this.blockchain.badges
    },
    createdAt: this.createdAt
  };
};

// Static method to find by wallet address
userSchema.statics.findByWallet = function(walletAddress) {
  return this.findOne({ walletAddress: walletAddress.toUpperCase() });
};

// Remove password from JSON output
userSchema.methods.toJSON = function() {
  const userObject = this.toObject();
  delete userObject.password;
  delete userObject.verification;
  delete userObject.__v;
  return userObject;
};

module.exports = mongoose.model('User', userSchema);