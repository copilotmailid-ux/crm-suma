/**
 * Shared JWT secret configuration helper.
 * Uses process.env.JWT_SECRET when set, with a development fallback when .env is absent.
 */
const DEFAULT_DEV_JWT_SECRET = 'placement_cell_crm_jwt_secret_key';

function getJwtSecret() {
  return process.env.JWT_SECRET || DEFAULT_DEV_JWT_SECRET;
}

module.exports = { getJwtSecret };
