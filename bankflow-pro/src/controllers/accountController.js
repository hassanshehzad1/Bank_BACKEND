const crypto = require('crypto');
const mongoose = require('mongoose');
const Ledger   = require('../models/Ledger');

const Account = require('../models/Account');

exports.createAccount = async (req, res) => {
  try {
    const userId = req.user._id;

    const { accountType, currency, description } = req.body;

    const accountNumber =
      'ACC-' +
      crypto
        .randomBytes(4)
        .toString('hex')
        .toUpperCase();

    const account = await Account.create({
      userId,
      accountNumber,
      accountType: accountType || 'SAVINGS',
      currency: currency || 'USD',
      description: description || '',
      status: 'ACTIVE',
    });

    return res.status(201).json({
      success: true,
      message: 'Account created successfully',
      data: { account },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.getAllAccounts = async (req, res) => {
  try {
    const userId = req.user._id;

    const { status, accountType } = req.query;
    const filter = {};

    if (status) filter.status = status;
    if (accountType) filter.accountType = accountType;

    const accounts = await Account.find({
      userId,
      ...filter,
    })
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: accounts.length,
      data: { accounts },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.getAccountById = async (req, res) => {
  try {
    const { id: accountId } = req.params;
    const userId = req.user._id;

    const account = await Account.findOne({
      _id: accountId,
      userId,
    }).lean();

    if (!account) {
      return res.status(404).json({
        success: false,
        message: 'Account not found',
      });
    }

    return res.status(200).json({
      success: true,
      data: { account },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateAccountStatus = async (req, res) => {
  try {
    const { id: accountId } = req.params;
    const userId = req.user._id;

    const { status } = req.body;

    const allowedStatuses = ['ACTIVE', 'INACTIVE', 'FROZEN'];
    if (!status || !allowedStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid status. Must be ACTIVE, INACTIVE or FROZEN',
      });
    }

    const account = await Account.findOneAndUpdate(
      { _id: accountId, userId },
      { status },
      { new: true, runValidators: true }
    );

    if (!account) {
      return res.status(404).json({
        success: false,
        message: 'Account not found',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Account status updated successfully',
      data: { account },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};






exports.getBalance = async (req, res) => {
  try {

    // ── Step 1: Get accountId from route params ──────────────────────────
    // Route will be GET /api/v1/accounts/:id/balance
    // :id is the MongoDB _id of the account
    const accountId = req.params.id;
    const userId    = req.user._id;

    // ── Step 2: Verify account exists and belongs to this user ───────────
    // User can only check balance of their OWN accounts
    // Include userId in query to prevent accessing other user accounts
    const account = await Account.findOne({
      _id:    accountId,
      userId: userId
    });

    if (!account) {
      return res.status(404).json({
        success: false,
        message: 'Account not found'
      });
    }

    // ── Step 3: Check account is not INACTIVE ────────────────────────────
    // INACTIVE accounts are closed — balance check not meaningful
    // FROZEN accounts can still check balance (just cannot transact)
    if (account.status === 'INACTIVE') {
      return res.status(400).json({
        success: false,
        message: 'Account is INACTIVE — cannot fetch balance'
      });
    }

    // ── Step 4: Derive balance using MongoDB Aggregation Pipeline ─────────
    // Balance is NEVER stored — always calculated from ledger entries
    // This is the single source of truth for all account balances
    //
    // Pipeline — 3 stages:
    //
    // Stage 1: $match
    //   Filter ledger to only entries for this specific accountId
    //   Convert string accountId to MongoDB ObjectId for matching
    //
    // Stage 2: $group
    //   Group all matched entries into one result document
    //   CREDIT entries → ADD    to balance (money received)
    //   DEBIT  entries → SUBTRACT from balance (money sent)
    //   $cond checks entryType and applies correct sign
    //   $sum accumulates all entries into final balance
    //
    // Stage 3: $project
    //   Shape the output document
    //   Remove internal _id field from result
    //   Keep only balance and totalEntries fields

    const result = await Ledger.aggregate([
      {
        // Stage 1: Match ledger entries for this account only
        $match: {
          accountId: new mongoose.Types.ObjectId(accountId)
        }
      },
      {
        // Stage 2: Calculate balance from all entries
        $group: {
          _id:           '$accountId',
          // Sum all credits as positive, all debits as negative
          balance: {
            $sum: {
              $cond: [
                { $eq: ['$entryType', 'CREDIT'] },
                '$amount',          // CREDIT → add
                { $multiply: ['$amount', -1] }  // DEBIT → subtract
              ]
            }
          },
          // Count total number of ledger entries for this account
          totalEntries: { $sum: 1 },
          // Get timestamp of most recent ledger entry
          lastTransaction: { $max: '$createdAt' }
        }
      },
      {
        // Stage 3: Shape the final output
        $project: {
          _id:             0,  // Remove MongoDB _id from result
          balance:         1,
          totalEntries:    1,
          lastTransaction: 1
        }
      }
    ]);

    // ── Step 5: Handle account with no ledger entries ─────────────────────
    // Brand new account with no transactions yet
    // Return zero balance with clear message
    const balanceData = result.length > 0 ? result[0] : {
      balance:         0,
      totalEntries:    0,
      lastTransaction: null
    };

    // ── Step 6: Get last 5 ledger entries for mini statement ─────────────
    // Show recent transaction history alongside balance
    // Sorted by newest first (createdAt: -1)
    // Limited to 5 entries to keep response light
    const recentEntries = await Ledger.find({ accountId })
      .sort({ createdAt: -1 })
      .limit(5)
      .populate({
        path:   'transactionId',
        select: 'transactionId type description completedAt'
      })
      .lean();

    // ── Step 7: Return complete balance response ──────────────────────────
    return res.status(200).json({
      success: true,
      message: 'Balance fetched successfully',
      data: {
        account: {
          id:            account._id,
          accountNumber: account.accountNumber,
          accountType:   account.accountType,
          status:        account.status,
          currency:      account.currency
        },
        balance: {
          available:       balanceData.balance,
          currency:        account.currency,
          totalEntries:    balanceData.totalEntries,
          lastTransaction: balanceData.lastTransaction
        },
        recentEntries: recentEntries.map(entry => ({
          entryType:       entry.entryType,
          amount:          entry.amount,
          balanceAfter:    entry.balanceAfter,
          description:     entry.description,
          transactionId:   entry.transactionId
            ? entry.transactionId.transactionId
            : null,
          transactionType: entry.transactionId
            ? entry.transactionId.type
            : null,
          date:            entry.createdAt
        }))
      }
    });

  } catch (error) {
    console.error('Get balance error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};
