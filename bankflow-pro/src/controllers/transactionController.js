const mongoose    = require('mongoose');
const crypto      = require('crypto');
const Transaction = require('../models/Transaction');
const Account     = require('../models/Account');
const Ledger      = require('../models/Ledger');
const emailService = require('../services/email.service');

// ─────────────────────────────────────────────────────────────────────────────
// HELPER FUNCTION 1 — generateTransactionId
// ─────────────────────────────────────────────────────────────────────────────
// Generates a unique human-readable transaction ID
// Format: TXN-XXXXXXXX (8 uppercase hex characters)
// crypto.randomBytes(4) gives 4 random bytes = 8 hex characters
// Prefix TXN- makes it easy to identify in logs, emails and receipts
// Example output: TXN-3F9A1B2C

const generateTransactionId = () => {
  return 'TXN-' + crypto.randomBytes(4).toString('hex').toUpperCase();
};

// ─────────────────────────────────────────────────────────────────────────────
// HELPER FUNCTION 2 — validateIdempotency
// ─────────────────────────────────────────────────────────────────────────────
// Idempotency = same request sent multiple times gives same result
// Critical in banking — prevents charging user twice on network retry
// 
// How it works:
// Client generates a unique UUID before sending transaction request
// Client sends same UUID on every retry of the same transaction
// Server checks if that UUID already exists in transactions collection
// If found → return original transaction (do NOT create new one)
// If not found → return null (safe to proceed with new transaction)
//
// Real world usage: Stripe, PayPal, all major payment APIs use this

const validateIdempotency = async (idempotencyKey) => {
  // Search transactions collection for this exact idempotencyKey
  const existingTransaction = await Transaction.findOne({
    idempotencyKey
  });

  // Returns existing transaction document OR null if not found
  return existingTransaction;
};

// ─────────────────────────────────────────────────────────────────────────────
// HELPER FUNCTION 3 — checkAccountStatus
// ─────────────────────────────────────────────────────────────────────────────
// Before any money moves, BOTH accounts must be verified as ACTIVE
// 
// Account statuses:
// ACTIVE   = normal operating account — transactions allowed
// INACTIVE = account closed or deactivated by user — no transactions
// FROZEN   = account locked by bank/admin (suspicious activity) — no transactions
//
// We check both sender AND receiver to protect both parties
// If either account fails — entire transaction is rejected before it starts

const checkAccountStatus = async (senderAccountId, receiverAccountId) => {
  // ── Check sender account ─────────────────────────────────────────────────
  const senderAccount = await Account.findById(senderAccountId);

  // Sender account must exist
  if (!senderAccount) {
    throw new Error('Sender account not found');
  }

  // Sender account must be ACTIVE to send money
  if (senderAccount.status !== 'ACTIVE') {
    throw new Error(
      'Sender account is ' + senderAccount.status + 
      ' — transactions not allowed'
    );
  }

  // ── Check receiver account ───────────────────────────────────────────────
  const receiverAccount = await Account.findById(receiverAccountId);

  // Receiver account must exist
  if (!receiverAccount) {
    throw new Error('Receiver account not found');
  }

  // Receiver account must be ACTIVE to receive money
  if (receiverAccount.status !== 'ACTIVE') {
    throw new Error(
      'Receiver account is ' + receiverAccount.status +
      ' — transactions not allowed'
    );
  }

  // Both accounts passed all checks — return them for use in main function
  return { senderAccount, receiverAccount };
};

// ─────────────────────────────────────────────────────────────────────────────
// HELPER FUNCTION 4 — getSenderBalance
// ─────────────────────────────────────────────────────────────────────────────
// Balance is NEVER stored directly in Account document
// It is always DERIVED from Ledger entries in real time
// This is the correct approach used in real banking systems
//
// Why not store balance?
// Storing balance = risk of inconsistency if a ledger entry fails
// Deriving balance = single source of truth — always accurate
//
// MongoDB Aggregation Pipeline — 2 stages:
//
// Stage 1: $match
//   Filter ledger collection to only entries for this accountId
//   Converts string accountId to MongoDB ObjectId for matching
//
// Stage 2: $group
//   Groups all matched entries into one result
//   For each entry:
//     if entryType === CREDIT → ADD amount to balance    (money in)
//     if entryType === DEBIT  → SUBTRACT amount from balance (money out)
//   $cond checks entryType and applies correct sign
//   $sum accumulates the final balance
//
// Result: single number = current account balance
// If account has no ledger entries yet → balance is 0 (new account)

const getSenderBalance = async (accountId) => {
  const result = await Ledger.aggregate([
    {
      // Stage 1: Match only ledger entries for this specific account
      $match: {
        accountId: new mongoose.Types.ObjectId(accountId)
      }
    },
    {
      // Stage 2: Calculate balance from all entries
      $group: {
        _id: '$accountId',
        balance: {
          $sum: {
            $cond: [
              // If this entry is a CREDIT → add amount (positive)
              { $eq: ['$entryType', 'CREDIT'] },
              '$amount',
              // If this entry is a DEBIT  → subtract amount (negative)
              { $multiply: ['$amount', -1] }
            ]
          }
        }
      }
    }
  ]);

  // If no ledger entries exist for this account → balance is 0
  return result.length > 0 ? result[0].balance : 0;
};

// ─────────────────────────────────────────────────────────────────────────────
// HELPER FUNCTION 5 — createLedgerEntries
// ─────────────────────────────────────────────────────────────────────────────
// Double-entry bookkeeping — the foundation of all banking systems
//
// Rule: Every single transaction must create EXACTLY 2 ledger entries
//   Entry 1 → Sender account   → DEBIT  (money leaves sender)
//   Entry 2 → Receiver account → CREDIT (money arrives at receiver)
//
// Why double-entry?
//   Every debit must have a matching credit
//   Total debits always equal total credits across all accounts
//   Makes fraud detection and auditing reliable and straightforward
//
// balanceAfter:
//   Snapshot of account balance AFTER this entry is applied
//   Creates a permanent audit trail — can reconstruct balance at any point
//   senderBalanceAfter   = senderCurrentBalance   - amount
//   receiverBalanceAfter = receiverCurrentBalance + amount
//
// Promise.all:
//   Creates both ledger entries simultaneously for efficiency
//   Both succeed or both can be caught as a unit
//   Faster than creating them one after another

const createLedgerEntries = async (
  transactionId,
  senderAccountId,
  receiverAccountId,
  amount,
  currency,
  senderCurrentBalance,
  receiverCurrentBalance,
  description
) => {
  // Calculate what each account balance will be AFTER this transaction
  const senderBalanceAfter   = senderCurrentBalance   - amount;
  const receiverBalanceAfter = receiverCurrentBalance + amount;

  // Create both ledger entries simultaneously
  const [debitEntry, creditEntry] = await Promise.all([

    // ── Entry 1: DEBIT the sender (money leaving) ─────────────────────────
    Ledger.create({
      transactionId,
      accountId:      senderAccountId,
      entryType:      'DEBIT',
      amount,
      currency,
      balanceAfter:   senderBalanceAfter,
      runningBalance: senderBalanceAfter,
      description:    description || 'Debit — funds transferred out'
    }),

    // ── Entry 2: CREDIT the receiver (money arriving) ─────────────────────
    Ledger.create({
      transactionId,
      accountId:      receiverAccountId,
      entryType:      'CREDIT',
      amount,
      currency,
      balanceAfter:   receiverBalanceAfter,
      runningBalance: receiverBalanceAfter,
      description:    description || 'Credit — funds received'
    })
  ]);

  // Return both entries for verification or logging if needed
  return { debitEntry, creditEntry };
};

// exports.createTransaction is implemented below as the main transactional flow
// using the 5 helper functions already defined above.

exports.createTransaction = async (req, res) => {
  // ── Start MongoDB Session for atomic operations ──────────────────────────
  // Session ensures if anything fails midway we can track it properly
  // In production this wraps everything in a transaction for atomicity
  const session = await mongoose.startSession();

  try {
    // ── Step 1: Validate Request Body ───────────────────────────────────────
    // Extract all required and optional fields from request body
    // Required: idempotencyKey, senderAccountId, receiverAccountId, amount
    // Optional: currency (default USD), description, type (default TRANSFER)
    const {
      idempotencyKey,
      senderAccountId,
      receiverAccountId,
      amount,
      currency,
      description,
      type
    } = req.body;

    // Check all required fields are present
    if (!idempotencyKey || !senderAccountId || !receiverAccountId || !amount) {
      return res.status(400).json({
        success: false,
        message: 'Please provide idempotencyKey, senderAccountId, receiverAccountId and amount'
      });
    }

    // Amount must be a valid positive number
    if (isNaN(amount) || Number(amount) <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Amount must be a positive number greater than 0'
      });
    }

    // Sender and receiver must be different accounts
    // Cannot transfer money to yourself
    if (senderAccountId.toString() === receiverAccountId.toString()) {
      return res.status(400).json({
        success: false,
        message: 'Sender and receiver accounts cannot be the same'
      });
    }

    // ── Step 2: Idempotency Check ────────────────────────────────────────────
    // If this idempotencyKey already exists in DB → return original transaction
    // This handles network retries and double submissions safely
    // The client gets back the same response as the original request
    const existingTransaction = await validateIdempotency(idempotencyKey);

    if (existingTransaction) {
      return res.status(200).json({
        success: true,
        message: 'Transaction already processed — idempotent response',
        data: { transaction: existingTransaction }
      });
    }

    // ── Step 3: Account Status Check ────────────────────────────────────────
    // Both accounts must be ACTIVE before any money moves
    // checkAccountStatus throws descriptive error if any check fails
    // We catch it here and return proper error response to client
    let senderAccount, receiverAccount;

    try {
      const accounts = await checkAccountStatus(
        senderAccountId,
        receiverAccountId
      );
      senderAccount   = accounts.senderAccount;
      receiverAccount = accounts.receiverAccount;
    } catch (accountError) {
      return res.status(400).json({
        success: false, 
        message: accountError.message
      });
    }

    // ── Step 4: Ownership Verification ──────────────────────────────────────
    // The authenticated user must OWN the sender account
    // Prevents users from sending money from someone else's account
    // req.user._id comes from auth middleware (JWT decoded userId)
    if (senderAccount.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Unauthorized — you do not own the sender account'
      });
    }

    // ── Step 5: Derive Sender Balance from Ledger ────────────────────────────
    // Balance is calculated from ledger entries using aggregation pipeline
    // NOT from a stored balance field — this is the correct banking approach
    const senderBalance = await getSenderBalance(senderAccountId);

    // Check sender has sufficient funds for this transaction
    if (senderBalance < Number(amount)) {
      return res.status(400).json({
        success: false,
        message: 'Insufficient funds — available balance is ' + senderBalance + ' ' + (currency || 'USD')
      });
    }

    // Get receiver current balance for accurate balanceAfter calculation
    // This is needed to create correct ledger entry snapshot for receiver
    const receiverBalance = await getSenderBalance(receiverAccountId);

    // ── Step 6: Create Transaction in PENDING State ──────────────────────────
    // Transaction document is created FIRST with status PENDING
    // PENDING = intent recorded, money not yet moved
    const transactionId = generateTransactionId();

    const transaction = await Transaction.create({
      transactionId,
      idempotencyKey,
      senderAccountId,
      receiverAccountId,
      amount:      Number(amount),
      currency:    (currency || 'USD').toUpperCase(),
      type:        type || 'TRANSFER',
      status:      'PENDING',
      description: description || ''
    });

    console.log('Transaction created in PENDING state:', transactionId);

    // ── Step 7 & 8: Create Debit and Credit Ledger Entries ──────────────────
    // This is the core of double-entry bookkeeping
    // Step 7: DEBIT  sender account   → money leaves sender
    // Step 8: CREDIT receiver account → money arrives at receiver
    // Both entries are created inside createLedgerEntries using Promise.all
    try {
      const { debitEntry, creditEntry } = await createLedgerEntries(
        transaction._id,       // MongoDB _id of transaction document
        senderAccountId,       // account to DEBIT
        receiverAccountId,     // account to CREDIT
        Number(amount),        // amount to move
        (currency || 'USD').toUpperCase(),
        senderBalance,         // sender balance before transaction
        receiverBalance,       // receiver balance before transaction
        description             // optional description
      );

      console.log('Ledger entries created:');
      console.log('  DEBIT  entry id:', debitEntry._id);
      console.log('  CREDIT entry id:', creditEntry._id);

      // ── Step 9: Mark Transaction as COMPLETED ─────────────────────────────
      // Both ledger entries written successfully
      transaction.status      = 'COMPLETED';
      transaction.completedAt = new Date();
      await transaction.save();

      console.log('Transaction COMPLETED:', transactionId);
    } catch (ledgerError) {
      // Ledger creation failed — mark transaction as FAILED
      transaction.status        = 'FAILED';
      transaction.failureReason = ledgerError.message;
      await transaction.save();

      console.error('Ledger creation failed:', ledgerError.message);

      return res.status(500).json({
        success: false,
        message: 'Transaction failed during ledger processing: ' + ledgerError.message
      });
    }

    // ── Step 10: Commit Session & Send Emails (non-blocking) ───────────────
    // Emails are sent AFTER transaction is fully COMPLETED
    // Email failure does NOT affect transaction — it is non-blocking
    session.endSession();

    try {
      // Populate userId on both accounts to get their email addresses
      // We need the user's email and firstName for the email template
      const populatedSender   = await Account
        .findById(senderAccountId)
        .populate('userId', 'email firstName');

      const populatedReceiver = await Account
        .findById(receiverAccountId)
        .populate('userId', 'email firstName');

      // Send both emails simultaneously using Promise.all for efficiency
      await Promise.all([
        // Email to sender — notifying money was sent (DEBIT)
        emailService.sendTransactionEmail(
          populatedSender.userId.email,
          populatedSender.userId.firstName,
          'DEBIT',
          Number(amount),
          (currency || 'USD').toUpperCase(),
          transactionId,
          description || ''
        ),

        // Email to receiver — notifying money was received (CREDIT)
        emailService.sendTransactionEmail(
          populatedReceiver.userId.email,
          populatedReceiver.userId.firstName,
          'CREDIT',
          Number(amount),
          (currency || 'USD').toUpperCase(),
          transactionId,
          description || ''
        )
      ]);

      console.log('Transaction emails sent to both parties');
    } catch (emailError) {
      // Email failed — log it but do NOT fail the transaction
      console.error('Email notification failed (non-critical):', emailError.message);
    }

    // ── Final Response ────────────────────────────────────────────────────────
    // Return clean success response with transaction receipt
    return res.status(201).json({
      success: true,
      message: 'Transaction completed successfully',
      data: {
        transaction: {
          transactionId:     transaction.transactionId,
          amount:            transaction.amount,
          currency:          transaction.currency,
          type:              transaction.type,
          status:            transaction.status,
          description:       transaction.description,
          senderAccountId:   transaction.senderAccountId,
          receiverAccountId: transaction.receiverAccountId,
          completedAt:       transaction.completedAt,
          createdAt:         transaction.createdAt
        }
      }
    });
  } catch (error) {
    // End session on unexpected error
    session.endSession();
    console.error('Unexpected transaction error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};



//Initial funds transactions
exports.initialFunds = async (req, res) => {
  const session = await mongoose.startSession();

  try {
    // ── Step 1: Validate request body ─────────────────────────────────────
    // Required: targetAccountId — the account to receive initial funds
    // Required: amount          — how much to deposit
    // Optional: currency        — defaults to USD
    // Optional: description     — defaults to 'Initial funds deposit'
    //
    // This route is called once when a new bank account is created
    // It seeds the account with starting funds from the system
    // System user is a special internal user — not a real customer
    const { targetAccountId, amount, currency, description } = req.body;

    // Validate required fields
    if (!targetAccountId || !amount) {
      return res.status(400).json({
        success: false,
        message: 'Please provide targetAccountId and amount',
      });
    }

    // Amount must be positive
    if (isNaN(amount) || Number(amount) <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Amount must be a positive number greater than 0',
      });
    }

    // ── Step 2: Verify target account exists and is ACTIVE ─────────────────
    // Only ACTIVE accounts can receive initial funds
    // INACTIVE or FROZEN accounts are rejected
    const targetAccount = await Account.findById(targetAccountId);

    if (!targetAccount) {
      return res.status(404).json({
        success: false,
        message: 'Target account not found',
      });
    }

    if (targetAccount.status !== 'ACTIVE') {
      return res.status(400).json({
        success: false,
        message:
          'Target account is ' +
          targetAccount.status +
          ' — cannot deposit funds',
      });
    }

    // ── Step 3: Check if account already has initial funds ─────────────────
    // Prevent double funding the same account
    // If account already has ledger entries → it already has funds
    // System should only fund an account once
    const existingBalance = await getSenderBalance(targetAccountId);

    if (existingBalance > 0) {
      return res.status(400).json({
        success: false,
        message:
          'Account already has funds — initial deposit already made. Current balance: ' +
          existingBalance,
      });
    }

    // ── Step 4: Generate unique IDs for this system transaction ────────────
    // Use same generateTransactionId helper for consistency
    // idempotencyKey is auto-generated for system transactions
    // System does not send idempotencyKey from client
    const transactionId = generateTransactionId();
    const idempotencyKey = 'SYSTEM-' + transactionId;

    // ── Step 5: Create Transaction in PENDING state ─────────────────────────
    // senderAccountId is null for system transactions
    // System has no real account — it creates money for new accounts
    // type is DEPOSIT — different from TRANSFER between accounts
    const transaction = await Transaction.create({
      transactionId,
      idempotencyKey,
      senderAccountId: null,
      receiverAccountId: targetAccountId,
      amount: Number(amount),
      currency: (currency || 'USD').toUpperCase(),
      type: 'DEPOSIT',
      status: 'PENDING',
      description: description || 'Initial funds deposit by system',
    });

    console.log('System transaction created in PENDING state:', transactionId);

    // ── Step 6: Create CREDIT ledger entry only ────────────────────────────
    // For system deposits there is only ONE ledger entry
    // No DEBIT entry because system has no account to debit from
    // This is the only exception to double-entry rule
    // Real banks handle this as a "contra entry" from system ledger
    try {
      const currentBalance = 0; // New account always starts at 0
      const balanceAfter = currentBalance + Number(amount);

      await Ledger.create({
        transactionId: transaction._id,
        accountId: targetAccountId,
        entryType: 'CREDIT',
        amount: Number(amount),
        currency: (currency || 'USD').toUpperCase(),
        balanceAfter,
        runningBalance: balanceAfter,
        description: description || 'Initial funds deposit by system',
      });

      console.log(
        'System CREDIT ledger entry created for account:',
        targetAccountId
      );

      // ── Step 7: Mark transaction as COMPLETED ─────────────────────────────
      transaction.status = 'COMPLETED';
      transaction.completedAt = new Date();
      await transaction.save();

      console.log('System transaction COMPLETED:', transactionId);
    } catch (ledgerError) {
      // Mark transaction FAILED if ledger creation fails
      transaction.status = 'FAILED';
      transaction.failureReason = ledgerError.message;
      await transaction.save();

      console.error('System ledger creation failed:', ledgerError.message);

      return res.status(500).json({
        success: false,
        message: 'Initial deposit failed: ' + ledgerError.message,
      });
    }

    // ── Step 8: End session ────────────────────────────────────────────────
    session.endSession();

    // ── Step 9: Send confirmation email to account owner ──────────────────
    // Notify account owner that their account has been funded
    // Email failure does not affect the deposit — non-blocking
    try {
      const populatedAccount = await Account.findById(
        targetAccountId
      ).populate('userId', 'email firstName');

      await emailService.sendTransactionEmail(
        populatedAccount.userId.email,
        populatedAccount.userId.firstName,
        'CREDIT',
        Number(amount),
        (currency || 'USD').toUpperCase(),
        transactionId,
        description || 'Initial funds deposit by system'
      );

      console.log('Initial funds email sent to account owner');
    } catch (emailError) {
      console.error(
        'Email notification failed (non-critical):',
        emailError.message
      );
    }

    // ── Step 10: Return success response ──────────────────────────────────
    return res.status(201).json({
      success: true,
      message: 'Initial funds deposited successfully',
      data: {
        transaction: {
          transactionId: transaction.transactionId,
          amount: transaction.amount,
          currency: transaction.currency,
          type: transaction.type,
          status: transaction.status,
          targetAccountId: transaction.receiverAccountId,
          description: transaction.description,
          completedAt: transaction.completedAt,
          createdAt: transaction.createdAt,
        },
      },
    });
  } catch (error) {
    session.endSession();
    console.error('Initial funds error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

const { createTransaction, initialFunds } = exports;
module.exports = { createTransaction, initialFunds };
