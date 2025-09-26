const mongoose = require('mongoose');
const User = require('../models/User');
const Event = require('../models/Event');
const Transaction = require('../models/Transaction');
require('dotenv').config();

async function createIndexes() {
  console.log('Creating database indexes...');

  try {
    // User indexes
    await User.collection.createIndex({ email: 1 }, { unique: true });
    await User.collection.createIndex({ walletAddress: 1 }, { unique: true, sparse: true });
    await User.collection.createIndex({ 'referral.referralCode': 1 }, { unique: true, sparse: true });
    await User.collection.createIndex({ createdAt: -1 });
    await User.collection.createIndex({ status: 1 });
    await User.collection.createIndex({ role: 1 });
    console.log('✅ User indexes created');

    // Event indexes
    await Event.collection.createIndex({ creator: 1 });
    await Event.collection.createIndex({ 'details.startTime': 1 });
    await Event.collection.createIndex({ 'details.endTime': 1 });
    await Event.collection.createIndex({ status: 1 });
    await Event.collection.createIndex({ categories: 1 });
    await Event.collection.createIndex({ tags: 1 });
    await Event.collection.createIndex({ 'settings.isPublic': 1 });
    await Event.collection.createIndex({ createdAt: -1 });
    await Event.collection.createIndex({ 'blockchain.eventId': 1 }, { unique: true, sparse: true });
    
    // Compound indexes for better query performance
    await Event.collection.createIndex({ 
      status: 1, 
      'settings.isPublic': 1, 
      'details.startTime': 1 
    });
    await Event.collection.createIndex({ 
      categories: 1, 
      'details.startTime': 1 
    });
    console.log('✅ Event indexes created');

    // Transaction indexes
    await Transaction.collection.createIndex({ user: 1 });
    await Transaction.collection.createIndex({ event: 1 });
    await Transaction.collection.createIndex({ type: 1 });
    await Transaction.collection.createIndex({ 'blockchain.transactionHash': 1 }, { unique: true });
    await Transaction.collection.createIndex({ status: 1 });
    await Transaction.collection.createIndex({ createdAt: -1 });
    await Transaction.collection.createIndex({ 'blockchain.network': 1 });
    
    // Compound indexes
    await Transaction.collection.createIndex({ user: 1, type: 1, createdAt: -1 });
    await Transaction.collection.createIndex({ event: 1, type: 1 });
    console.log('✅ Transaction indexes created');

    console.log('🎉 All indexes created successfully!');

  } catch (error) {
    console.error('❌ Error creating indexes:', error);
    throw error;
  }
}

async function seedData() {
  console.log('Seeding initial data...');

  try {
    // Check if admin user exists
    const adminExists = await User.findOne({ role: 'admin' });
    
    if (!adminExists) {
      // Create admin user
      const admin = new User({
        email: 'admin@lumaclone.com',
        password: 'admin123', // Change this in production!
        profile: {
          firstName: 'Admin',
          lastName: 'User'
        },
        role: 'admin',
        verification: {
          isEmailVerified: true
        }
      });
      
      admin.generateReferralCode();
      await admin.save();
      console.log('✅ Admin user created');
    } else {
      console.log('ℹ️  Admin user already exists');
    }

    // Create sample categories data (you might want to store this in a separate collection)
    console.log('✅ Sample data seeded');

  } catch (error) {
    console.error('❌ Error seeding data:', error);
    throw error;
  }
}

async function migrate() {
  try {
    console.log('🚀 Starting database migration...');
    
    // Connect to database
    await mongoose.connect(process.env.MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });
    console.log('📦 Connected to MongoDB');

    // Create indexes
    await createIndexes();

    // Seed initial data
    await seedData();

    console.log('✅ Migration completed successfully!');
    
  } catch (error) {
    console.error('❌ Migration failed:', error);
    process.exit(1);
  } finally {
    await mongoose.connection.close();
    console.log('📦 Database connection closed');
  }
}

// Run migration if called directly
if (require.main === module) {
  migrate();
}

module.exports = { migrate, createIndexes, seedData };