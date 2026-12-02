/**
 * Login Seed Script: Seeds default Admin (`admin` / `123`) and Student (`deva` / `123`) accounts.
 *
 * Usage:
 *   node src/utils/seedLogins.js
 *   npm run seed:logins
 */

require('dotenv').config();
const mongoose = require('mongoose');
const Student = require('../models/Student');
const seedAdmin = require('./seedAdmin');
const { getCurrentFinalYearBatch } = require('./batchUtils');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/placement-crm';

/**
 * Ensures the default student login (`DEVA` / `123`) exists in the Student collection.
 *
 * @param {object} [options]
 * @param {boolean} [options.resetPassword=true] When true, resets the seeded student's password to `'123'`.
 */
async function seedStudentLogin({ resetPassword = true } = {}) {
  const existing = await Student.findOne({ rollNumber: /^DEVA$/i }).select('+password');

  if (!existing) {
    const emailConflict = await Student.findOne({ email: 'deva@college.edu' });
    const studentEmail = emailConflict ? 'deva.student@college.edu' : 'deva@college.edu';

    await Student.create({
      name: 'Deva',
      rollNumber: 'DEVA',
      email: studentEmail,
      phone: '9876543210',
      department: 'CSE',
      batch: getCurrentFinalYearBatch(),
      cgpa: 8.5,
      tenthPercentage: 90,
      twelfthPercentage: 88,
      currentArrears: 0,
      historyOfArrears: 0,
      skills: ['JavaScript', 'React', 'Node.js', 'MongoDB'],
      careerPreference: 'Placement',
      status: 'not_placed',
      gender: 'Male',
      dob: '2005-05-15',
      address: '14, Gandhi Road, Theni - 625531',
      password: '123',
    });
    console.log('Default student seeded: deva (Roll: DEVA) / 123');
    return;
  }

  let modified = false;
  if (!existing.batch) {
    existing.batch = getCurrentFinalYearBatch();
    modified = true;
  }
  if (resetPassword || !existing.password) {
    existing.password = '123';
    modified = true;
  }

  if (modified) {
    await existing.save();
    console.log(`Updated student credentials: ${existing.rollNumber} / 123`);
  } else {
    console.log(`Student login already exists (${existing.rollNumber}), skipping seed`);
  }
}

/**
 * Seeds both Admin (`admin` / `123`) and Student (`deva` / `123`) login accounts.
 */
async function seedLogins(isStandalone = true, options = { resetPassword: true }) {
  try {
    if (isStandalone && mongoose.connection.readyState === 0) {
      await mongoose.connect(MONGO_URI);
      console.log('Connected to MongoDB for seeding logins...');
    }

    await seedAdmin(options);
    await seedStudentLogin(options);

    if (isStandalone) {
      await mongoose.disconnect();
      process.exit(0);
    }
  } catch (error) {
    console.error('Error seeding logins:', error.message);
    if (isStandalone) {
      await mongoose.disconnect();
      process.exit(1);
    }
    throw error;
  }
}

if (require.main === module) {
  seedLogins(true, { resetPassword: true });
}

module.exports = { seedLogins, seedStudentLogin };
