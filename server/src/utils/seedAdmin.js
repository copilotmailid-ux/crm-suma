const Admin = require('../models/Admin');

const DEFAULT_ADMINS = [
  { name: 'Admin', email: 'admin', password: '123' },
  { name: 'Super Admin', email: 'admin@placementcell.com', password: 'Admin@123' },
];

/**
 * Seeds default admin login accounts (`admin` / `123` and `admin@placementcell.com` / `Admin@123`).
 *
 * @param {object} [options]
 * @param {boolean} [options.resetPassword=true] When true, resets `admin` account password to `'123'`.
 */
const seedAdmin = async ({ resetPassword = true } = {}) => {
  try {
    for (const cfg of DEFAULT_ADMINS) {
      const existing = await Admin.findOne({ email: cfg.email }).select('+password');

      if (!existing) {
        await Admin.create(cfg);
        console.log(`Default admin seeded: ${cfg.email} / ${cfg.password}`);
      } else if ((cfg.email === 'admin' && resetPassword) || !existing.password) {
        existing.password = cfg.password;
        await existing.save();
        console.log(`Updated admin credentials: ${cfg.email} / ${cfg.password}`);
      } else {
        console.log(`Admin already exists (${cfg.email}), skipping seed`);
      }
    }
  } catch (error) {
    console.error('Error seeding admin:', error.message);
  }
};

module.exports = seedAdmin;
