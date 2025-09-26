const { body, param, query, validationResult } = require('express-validator');
const mongoose = require('mongoose');

// Handle validation errors
const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: errors.array()
    });
  }
  next();
};

// Common validations
const validateObjectId = (field) => {
  return param(field).custom((value) => {
    if (!mongoose.Types.ObjectId.isValid(value)) {
      throw new Error(`Invalid ${field}`);
    }
    return true;
  });
};

const validateEmail = () => {
  return body('email')
    .isEmail()
    .normalizeEmail()
    .withMessage('Please provide a valid email address');
};

const validatePassword = () => {
  return body('password')
    .isLength({ min: 6 })
    .withMessage('Password must be at least 6 characters long')
    .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/)
    .withMessage('Password must contain at least one uppercase letter, one lowercase letter, and one number');
};

const validateWalletAddress = () => {
  return body('walletAddress')
    .matches(/^0x[a-fA-F0-9]{40}$/)
    .withMessage('Invalid Ethereum wallet address');
};

// User validation
const validateUserRegistration = [
  validateEmail(),
  body('profile.firstName')
    .trim()
    .isLength({ min: 1, max: 50 })
    .withMessage('First name is required and must be less than 50 characters'),
  body('profile.lastName')
    .trim()
    .isLength({ min: 1, max: 50 })
    .withMessage('Last name is required and must be less than 50 characters'),
  body('password')
    .optional()
    .isLength({ min: 6 })
    .withMessage('Password must be at least 6 characters long'),
  body('walletAddress')
    .optional()
    .matches(/^0x[a-fA-F0-9]{40}$/)
    .withMessage('Invalid Ethereum wallet address'),
  body('referralCode')
    .optional()
    .isLength({ min: 6, max: 6 })
    .isAlphanumeric()
    .withMessage('Referral code must be 6 alphanumeric characters'),
  handleValidationErrors
];

const validateUserLogin = [
  validateEmail(),
  body('password')
    .notEmpty()
    .withMessage('Password is required'),
  handleValidationErrors
];

const validateWalletLogin = [
  validateWalletAddress(),
  body('signature')
    .notEmpty()
    .withMessage('Signature is required'),
  body('message')
    .notEmpty()
    .withMessage('Message is required'),
  handleValidationErrors
];

// Event validation
const validateEventCreation = [
  body('title')
    .trim()
    .isLength({ min: 1, max: 200 })
    .withMessage('Title is required and must be less than 200 characters'),
  body('description')
    .trim()
    .isLength({ min: 10, max: 2000 })
    .withMessage('Description must be between 10 and 2000 characters'),
  body('details.startTime')
    .isISO8601()
    .toDate()
    .custom((value) => {
      if (value <= new Date()) {
        throw new Error('Start time must be in the future');
      }
      return true;
    }),
  body('details.endTime')
    .isISO8601()
    .toDate()
    .custom((value, { req }) => {
      if (value <= new Date(req.body.details.startTime)) {
        throw new Error('End time must be after start time');
      }
      return true;
    }),
  body('ticketing.price')
    .isFloat({ min: 0 })
    .withMessage('Price must be a positive number'),
  body('ticketing.maxAttendees')
    .isInt({ min: 1, max: 10000 })
    .withMessage('Max attendees must be between 1 and 10,000'),
  body('ticketing.currency')
    .isIn(['ETH', 'USDC', 'FREE'])
    .withMessage('Currency must be ETH, USDC, or FREE'),
  body('media.coverImage')
    .notEmpty()
    .withMessage('Cover image is required'),
  body('categories')
    .isArray({ min: 1, max: 3 })
    .withMessage('At least 1 and at most 3 categories required'),
  body('categories.*')
    .isIn([
      'conference', 'workshop', 'meetup', 'networking', 'entertainment',
      'sports', 'education', 'charity', 'business', 'technology',
      'art', 'music', 'food', 'travel', 'other'
    ])
    .withMessage('Invalid category'),
  handleValidationErrors
];

const validateEventUpdate = [
  validateObjectId('eventId'),
  body('title')
    .optional()
    .trim()
    .isLength({ min: 1, max: 200 })
    .withMessage('Title must be less than 200 characters'),
  body('description')
    .optional()
    .trim()
    .isLength({ min: 10, max: 2000 })
    .withMessage('Description must be between 10 and 2000 characters'),
  body('details.startTime')
    .optional()
    .isISO8601()
    .toDate()
    .custom((value) => {
      if (value <= new Date()) {
        throw new Error('Start time must be in the future');
      }
      return true;
    }),
  handleValidationErrors
];

// Ticket validation
const validateTicketPurchase = [
  validateObjectId('eventId'),
  body('quantity')
    .optional()
    .isInt({ min: 1, max: 10 })
    .withMessage('Quantity must be between 1 and 10'),
  handleValidationErrors
];

// Query validation
const validatePagination = [
  query('page')
    .optional()
    .isInt({ min: 1 })
    .withMessage('Page must be a positive integer'),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 100 })
    .withMessage('Limit must be between 1 and 100'),
  handleValidationErrors
];

const validateEventQuery = [
  query('category')
    .optional()
    .isIn([
      'conference', 'workshop', 'meetup', 'networking', 'entertainment',
      'sports', 'education', 'charity', 'business', 'technology',
      'art', 'music', 'food', 'travel', 'other'
    ])
    .withMessage('Invalid category'),
  query('startDate')
    .optional()
    .isISO8601()
    .toDate()
    .withMessage('Invalid start date'),
  query('endDate')
    .optional()
    .isISO8601()
    .toDate()
    .withMessage('Invalid end date'),
  query('minPrice')
    .optional()
    .isFloat({ min: 0 })
    .withMessage('Min price must be a positive number'),
  query('maxPrice')
    .optional()
    .isFloat({ min: 0 })
    .withMessage('Max price must be a positive number'),
  query('search')
    .optional()
    .trim()
    .isLength({ min: 1, max: 100 })
    .withMessage('Search query must be between 1 and 100 characters'),
  handleValidationErrors
];

module.exports = {
  handleValidationErrors,
  validateObjectId,
  validateEmail,
  validatePassword,
  validateWalletAddress,
  validateUserRegistration,
  validateUserLogin,
  validateWalletLogin,
  validateEventCreation,
  validateEventUpdate,
  validateTicketPurchase,
  validatePagination,
  validateEventQuery
};