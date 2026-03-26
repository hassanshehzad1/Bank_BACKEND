const mongoose = require('mongoose');

const blacklistSchema = new mongoose.Schema({

  // The full JWT token string that has been invalidated
  token: {
    type:     String,
    required: true,
    unique:   true
  },

  // Which user logged out — useful for audit trail
  userId: {
    type:     mongoose.Schema.Types.ObjectId,
    ref:      'User',
    required: true,
    index:    true
  },

  // When this blacklist record was created
  createdAt: {
    type:    Date,
    default: Date.now
  },

  // When the original JWT token expires
  // MongoDB TTL index auto-deletes document at this time
  expiresAt: {
    type:     Date,
    required: true
  }

});

// TTL Index — auto deletes document when expiresAt is reached
// expireAfterSeconds: 0 = delete exactly AT expiresAt time
blacklistSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0 }
);

const Blacklist = mongoose.model('Blacklist', blacklistSchema);

module.exports = Blacklist;