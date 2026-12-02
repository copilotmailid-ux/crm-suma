const jwt = require('jsonwebtoken');
const Admin = require('../models/Admin');
const { getJwtSecret } = require('../utils/jwtConfig');
const { escapeRegex } = require('../utils/regexUtils');

// Generate JWT
const generateToken = (id) => {
  return jwt.sign({ id }, getJwtSecret(), {
    expiresIn: process.env.JWT_EXPIRE || '7d',
  });
};

// @desc    Login admin
// @route   POST /api/auth/login
exports.login = async (req, res, next) => {
  try {
    const { email, username, password } = req.body;
    const rawIdentifier = email || username;

    if (!rawIdentifier || !password) {
      res.status(400);
      throw new Error('Please provide username/email and password');
    }

    const identifier = rawIdentifier.trim();
    let admin = await Admin.findOne({ email: identifier.toLowerCase() }).select('+password');

    if (!admin) {
      admin = await Admin.findOne({
        name: { $regex: new RegExp(`^${escapeRegex(identifier)}$`, 'i') },
      }).select('+password');
    }

    if (!admin || !(await admin.comparePassword(password))) {
      res.status(401);
      throw new Error('Invalid username/email or password');
    }

    res.json({
      _id: admin._id,
      name: admin.name,
      email: admin.email,
      token: generateToken(admin._id),
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get current admin profile
// @route   GET /api/auth/me
exports.getMe = async (req, res, next) => {
  try {
    const admin = await Admin.findById(req.admin._id);
    res.json({
      _id: admin._id,
      name: admin.name,
      email: admin.email,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Change password
// @route   PUT /api/auth/change-password
exports.changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;

    const admin = await Admin.findById(req.admin._id).select('+password');

    if (!(await admin.comparePassword(currentPassword))) {
      res.status(400);
      throw new Error('Current password is incorrect');
    }

    admin.password = newPassword;
    await admin.save();

    res.json({ message: 'Password changed successfully' });
  } catch (error) {
    next(error);
  }
};
