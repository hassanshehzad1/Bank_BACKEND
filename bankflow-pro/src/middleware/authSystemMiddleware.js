// This middleware protects system-only routes
// Only users with systemUser: true can access these routes
// systemUser field has select: false so we must explicitly select it
// Regular users can never access system fund routes

const jwt      = require('jsonwebtoken');
const User     = require('../models/User');

const authSystemMiddleware = async (req, res, next) => {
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

    // ── Step 3: Find user with systemUser field ────────────────────────────
    // systemUser has select: false — must explicitly select it
    const user = await User.findById(decoded.id).select('+systemUser');

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Access denied — user not found'
      });
    }

    // ── Step 4: Check systemUser flag ─────────────────────────────────────
    // Only system users can access this route
    if (!user.systemUser) {
      return res.status(403).json({
        success: false,
        message: 'Access denied — system privileges required'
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

module.exports = { authSystemMiddleware };