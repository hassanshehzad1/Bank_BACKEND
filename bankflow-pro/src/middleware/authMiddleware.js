

// Creating auth middleware to verify the token and get the user details
const jwt       = require('jsonwebtoken');
const User      = require('../models/User');
const Blacklist = require('../models/Blacklist');

const authMiddleware = async (req, res, next) => {
  try {

    // ── Step 1: Extract token ──────────────────────────────────────────────
    let token;

    if (req.cookies && req.cookies.bankflow_token) {
      token = req.cookies.bankflow_token;
    } else if (
      req.headers.authorization &&
      req.headers.authorization.startsWith('Bearer ')
    ) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Access denied — no token provided'
      });
    }

    // ── Step 2: Verify JWT ─────────────────────────────────────────────────
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // ── Step 3: Check blacklist ────────────────────────────────────────────
    // If token is blacklisted — user already logged out
    // Reject immediately even if JWT is still valid
    const isBlacklisted = await Blacklist.findOne({ token });

    if (isBlacklisted) {
      return res.status(401).json({
        success: false,
        message: 'Token has been invalidated — please login again'
      });
    }

    // ── Step 4: Find user ──────────────────────────────────────────────────
    const user = await User.findById(decoded.id);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User not found'
      });
    }

    // ── Step 5: Attach user and proceed ───────────────────────────────────
    req.user = user;
    next();

  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Access denied — invalid token'
    });
  }
};

// Creating auth middleware to verify the token and get the user details system

module.exports = {
  authMiddleware,
};
