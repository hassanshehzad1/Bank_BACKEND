const router = require('express').Router();

const { authMiddleware: protect } = require('../middleware/authMiddleware');
const { authSystemMiddleware } = require('../middleware/authSystemMiddleware');

const { createTransaction, initialFunds } = require('../controllers/transactionController');

// POST / → create a new transaction (protected route)
router.post('/', protect, createTransaction);

// System-only: seed initial funds to an account (system user JWT required)
router.post('/system/initial-funds', authSystemMiddleware, initialFunds);

module.exports = router;
