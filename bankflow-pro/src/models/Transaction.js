const mongoose = require('mongoose');

const transactionSchema = new mongoose.Schema(
  {
    transactionId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    senderAccountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Account',
      required: false,
      default: null,
      index: true,
    },
    receiverAccountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Account',
      required: true,
      index: true,
    },
    amount: {
      type: Number,
      required: true,
      min: [0.01, 'Amount must be greater than 0'],
    },
    currency: {
      type: String,
      required: true,
      default: 'USD',
      uppercase: true,
      trim: true,
    },
    type: {
      type: String,
      required: true,
      enum: ['TRANSFER', 'DEPOSIT', 'WITHDRAWAL'],
      default: 'TRANSFER',
    },
    status: {
      type: String,
      required: true,
      enum: ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'REVERSED'],
      default: 'PENDING',
      index: true,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 255,
    },
    metadata: {
      type: Map,
      of: String,
    },
    failureReason: {
      type: String,
      trim: true,
    },
    completedAt: {
      type: Date,
    },
  },
  { timestamps: true }
);

transactionSchema.index({ createdAt: 1 });
transactionSchema.index({ senderAccountId: 1, status: 1 });
transactionSchema.index({ receiverAccountId: 1, status: 1 });
transactionSchema.index({ createdAt: -1, status: 1 });

const Transaction = mongoose.model('Transaction', transactionSchema);

module.exports = Transaction;

