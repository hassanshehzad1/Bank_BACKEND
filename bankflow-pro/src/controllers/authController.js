const User = require("../models/User");
const jwt = require("jsonwebtoken");
const emailService = require("../services/email.service");
const Blacklist = require('../models/Blacklist');
// REGISTER
exports.register = async (req, res) => {
  try {
    const { firstName, lastName, email, password } = req.body;

    if (!firstName || !lastName || !email || !password) {
      return res
        .status(400)
        .json({
          success: false,
          message: "Please provide all required fields",
        });
    }

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res
        .status(400)
        .json({ success: false, message: "Email already registered" });
    }

    const user = await User.create({ firstName, lastName, email, password });

    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, {
      expiresIn: process.env.JWT_EXPIRES_IN,
    });

    res.cookie("bankflow_token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    await emailService.sendRegistrationEmail(user.email, user.fullName);
    return res.status(201).json({
      success: true,
      token,
      user: {
        id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// LOGIN
exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res
        .status(400)
        .json({ success: false, message: "Please provide email and password" });
    }

    const user = await User.findOne({ email }).select("+password");

    if (!user) {
      return res
        .status(401)
        .json({ success: false, message: "Invalid email or password" });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res
        .status(401)
        .json({ success: false, message: "Invalid email or password" });
    }

    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, {
      expiresIn: process.env.JWT_EXPIRES_IN,
    });

    res.cookie("bankflow_token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return res.status(200).json({
      success: true,
      token,
      user: {
        id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};


//Logout
exports.logout = async (req, res) => {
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

    // No token — already logged out
    if (!token) {
      return res.status(400).json({
        success: false,
        message: 'No token found — already logged out'
      });
    }

    // ── Step 2: Decode token to get userId and expiry ─────────────────────
    // jwt.decode does NOT verify — just reads payload
    // Works even if token is about to expire
    const decoded = jwt.decode(token);

    if (!decoded) {
      return res.status(400).json({
        success: false,
        message: 'Invalid token — cannot process logout'
      });
    }

    // ── Step 3: Check if already blacklisted ──────────────────────────────
    const alreadyBlacklisted = await Blacklist.findOne({ token });

    if (alreadyBlacklisted) {
      res.clearCookie('bankflow_token');
      return res.status(200).json({
        success: true,
        message: 'Already logged out'
      });
    }

    // ── Step 4: Add token to blacklist ────────────────────────────────────
    // expiresAt = JWT exp claim converted from seconds to milliseconds
    // MongoDB TTL index will auto-delete this document at expiresAt
    await Blacklist.create({
      token,
      userId:    decoded.id,
      expiresAt: new Date(decoded.exp * 1000)
    });

    console.log('Token blacklisted for user:', decoded.id);

    // ── Step 5: Clear cookie from browser ─────────────────────────────────
    // Cookie options must match exactly what was set during login
    res.clearCookie('bankflow_token', {
      httpOnly: true,
      secure:   process.env.NODE_ENV === 'production',
      sameSite: 'strict'
    });

    // ── Step 6: Return success ─────────────────────────────────────────────
    return res.status(200).json({
      success: true,
      message: 'Logged out successfully'
    });

  } catch (error) {
    console.error('Logout error:', error.message);
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};