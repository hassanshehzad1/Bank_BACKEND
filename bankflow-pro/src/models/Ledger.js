const mongoose = require('mongoose');

const ledgerSchema = new mongoose.Schema(
  {
    transactionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Transaction',
      required: true,
      index: true,
      immutable:true,
    },
    accountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Account',
      required: true,
      index: true,
      immutable:true,
    },
    entryType: {
      type: String,
      required: true,
      enum: ['DEBIT', 'CREDIT'],
      index: true,
      immutable:true,
    },
    amount: {
      type: Number,
      required: true,
      min: [0.01, 'Amount must be greater than 0'],
      immutable:true,
    },
    currency: {
      type: String,
      required: true,
      default: 'USD',
      uppercase: true,
      trim: true,
      immutable:true,
    },
    balanceAfter: {
      type: Number,
      required: true,
      immutable:true,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 255,
      immutable:true,
    },
    runningBalance: {
      type: Number,
      required: true,
      immutable:true,
    },
  },
  { timestamps: true }
);

ledgerSchema.index({ createdAt: 1 });
ledgerSchema.index({ accountId: 1, createdAt: -1 });
ledgerSchema.index({ accountId: 1, entryType: 1 });
ledgerSchema.index({ transactionId: 1, accountId: 1 });

//Prevent Ledger modification
function preventLedgerModification (){
  throw new Error("Ledger enteries are immutable and cannot be modified or deleted once created");
}

ledgerSchema.pre("findOneAndUpdate", preventLedgerModification);
ledgerSchema.pre("updateOne", preventLedgerModification);
ledgerSchema.pre("deleteOne", preventLedgerModification);
ledgerSchema.pre("remove", preventLedgerModification);
ledgerSchema.pre("deleteMany", preventLedgerModification);
ledgerSchema.pre("findOneAndDelete", preventLedgerModification);
ledgerSchema.pre("findOneAndReplace", preventLedgerModification);

const Ledger = mongoose.model('Ledger', ledgerSchema);

module.exports = Ledger;

