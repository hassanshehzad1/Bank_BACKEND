const mongoose = require('mongoose');

const accountSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    accountNumber: {
      type: String,
      unique: true,
      trim: true,
    },
    accountType: {
      type: String,
      required: true,
      enum: ['SAVINGS', 'CURRENT', 'FIXED_DEPOSIT'],
      default: 'SAVINGS',
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'INACTIVE', 'FROZEN'],
      default: 'ACTIVE',
      index: true,
    },
    currency: {
      type: String,
      default: 'USD',
      uppercase: true,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 255,
    },
  },
  { timestamps: true }
);

accountSchema.index({ userId: 1, status: 1 });

const Account = mongoose.model('Account', accountSchema);

module.exports = Account;

