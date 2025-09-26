const mongoose = require('mongoose');

const eventSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true,
    maxlength: 200
  },
  description: {
    type: String,
    required: true,
    maxlength: 2000
  },
  creator: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  blockchain: {
    eventId: {
      type: Number,
      unique: true,
      sparse: true
    },
    ticketContract: {
      type: String,
      default: null
    },
    transactionHash: {
      type: String,
      default: null
    },
    blockNumber: {
      type: Number,
      default: null
    }
  },
  details: {
    startTime: {
      type: Date,
      required: true
    },
    endTime: {
      type: Date,
      required: true
    },
    timezone: {
      type: String,
      default: 'UTC'
    },
    venue: {
      name: String,
      address: String,
      city: String,
      country: String,
      coordinates: {
        lat: Number,
        lng: Number
      },
      isVirtual: {
        type: Boolean,
        default: false
      },
      virtualLink: String
    }
  },
  ticketing: {
    price: {
      type: Number,
      required: true,
      min: 0
    },
    currency: {
      type: String,
      enum: ['ETH', 'USDC', 'FREE'],
      default: 'ETH'
    },
    maxAttendees: {
      type: Number,
      required: true,
      min: 1
    },
    totalSold: {
      type: Number,
      default: 0
    },
    salesStart: {
      type: Date,
      default: Date.now
    },
    salesEnd: {
      type: Date,
      required: true
    },
    transferable: {
      type: Boolean,
      default: true
    },
    refundable: {
      type: Boolean,
      default: false
    },
    refundDeadline: Date
  },
  media: {
    coverImage: {
      type: String,
      required: true
    },
    gallery: [String],
    video: String
  },
  settings: {
    isPublic: {
      type: Boolean,
      default: true
    },
    requireApproval: {
      type: Boolean,
      default: false
    },
    allowWaitlist: {
      type: Boolean,
      default: true
    },
    maxTicketsPerUser: {
      type: Number,
      default: 5,
      min: 1
    }
  },
  categories: [{
    type: String,
    enum: [
      'conference',
      'workshop',
      'meetup',
      'networking',
      'entertainment',
      'sports',
      'education',
      'charity',
      'business',
      'technology',
      'art',
      'music',
      'food',
      'travel',
      'other'
    ]
  }],
  tags: [String],
  attendees: [{
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    ticketId: String,
    purchaseDate: {
      type: Date,
      default: Date.now
    },
    checkInTime: Date,
    poapMinted: {
      type: Boolean,
      default: false
    },
    status: {
      type: String,
      enum: ['registered', 'checked-in', 'no-show'],
      default: 'registered'
    }
  }],
  waitlist: [{
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    joinDate: {
      type: Date,
      default: Date.now
    },
    notified: {
      type: Boolean,
      default: false
    }
  }],
  status: {
    type: String,
    enum: ['draft', 'published', 'cancelled', 'completed'],
    default: 'draft'
  },
  analytics: {
    views: {
      type: Number,
      default: 0
    },
    shares: {
      type: Number,
      default: 0
    },
    favorites: {
      type: Number,
      default: 0
    },
    checkInRate: {
      type: Number,
      default: 0
    }
  },
  poap: {
    enabled: {
      type: Boolean,
      default: true
    },
    name: String,
    description: String,
    image: String,
    minted: {
      type: Number,
      default: 0
    }
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Indexes
eventSchema.index({ creator: 1 });
eventSchema.index({ 'details.startTime': 1 });
eventSchema.index({ 'details.endTime': 1 });
eventSchema.index({ status: 1 });
eventSchema.index({ categories: 1 });
eventSchema.index({ tags: 1 });
eventSchema.index({ 'settings.isPublic': 1 });
eventSchema.index({ createdAt: -1 });
eventSchema.index({ 'blockchain.eventId': 1 });

// Virtual for available tickets
eventSchema.virtual('availableTickets').get(function() {
  return this.ticketing.maxAttendees - this.ticketing.totalSold;
});

// Virtual for is sold out
eventSchema.virtual('isSoldOut').get(function() {
  return this.ticketing.totalSold >= this.ticketing.maxAttendees;
});

// Virtual for is active
eventSchema.virtual('isActive').get(function() {
  const now = new Date();
  return this.status === 'published' && 
         this.details.startTime > now && 
         this.ticketing.salesEnd > now;
});

// Virtual for is past
eventSchema.virtual('isPast').get(function() {
  return this.details.endTime < new Date();
});

// Virtual for duration in hours
eventSchema.virtual('durationHours').get(function() {
  const duration = this.details.endTime - this.details.startTime;
  return Math.round(duration / (1000 * 60 * 60));
});

// Pre-save middleware
eventSchema.pre('save', function(next) {
  // Ensure sales end is before event start
  if (this.ticketing.salesEnd > this.details.startTime) {
    this.ticketing.salesEnd = this.details.startTime;
  }
  
  // Set refund deadline if refundable
  if (this.ticketing.refundable && !this.ticketing.refundDeadline) {
    // Default: 24 hours before event
    this.ticketing.refundDeadline = new Date(this.details.startTime.getTime() - 24 * 60 * 60 * 1000);
  }
  
  next();
});

// Method to add attendee
eventSchema.methods.addAttendee = function(userId, ticketId) {
  if (!this.attendees.find(a => a.user.toString() === userId.toString())) {
    this.attendees.push({
      user: userId,
      ticketId: ticketId
    });
    this.ticketing.totalSold += 1;
  }
};

// Method to check in attendee
eventSchema.methods.checkInAttendee = function(userId) {
  const attendee = this.attendees.find(a => a.user.toString() === userId.toString());
  if (attendee && attendee.status === 'registered') {
    attendee.status = 'checked-in';
    attendee.checkInTime = new Date();
    return true;
  }
  return false;
};

// Method to get event summary
eventSchema.methods.getSummary = function() {
  return {
    _id: this._id,
    title: this.title,
    description: this.description.substring(0, 200) + '...',
    creator: this.creator,
    details: {
      startTime: this.details.startTime,
      endTime: this.details.endTime,
      venue: this.details.venue
    },
    ticketing: {
      price: this.ticketing.price,
      currency: this.ticketing.currency,
      availableTickets: this.availableTickets
    },
    media: {
      coverImage: this.media.coverImage
    },
    categories: this.categories,
    status: this.status,
    createdAt: this.createdAt
  };
};

// Static method to find upcoming events
eventSchema.statics.findUpcoming = function(limit = 10) {
  return this.find({
    status: 'published',
    'settings.isPublic': true,
    'details.startTime': { $gt: new Date() }
  })
  .sort({ 'details.startTime': 1 })
  .limit(limit)
  .populate('creator', 'profile.firstName profile.lastName profile.avatar');
};

// Static method to find events by category
eventSchema.statics.findByCategory = function(category, limit = 10) {
  return this.find({
    status: 'published',
    'settings.isPublic': true,
    categories: category,
    'details.startTime': { $gt: new Date() }
  })
  .sort({ 'details.startTime': 1 })
  .limit(limit)
  .populate('creator', 'profile.firstName profile.lastName profile.avatar');
};

module.exports = mongoose.model('Event', eventSchema);