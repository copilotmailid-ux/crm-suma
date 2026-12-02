const express = require('express');
const router = express.Router();
const {
  getDpcs,
  createDpc,
  updateDpc,
  deleteDpc,
} = require('../controllers/dpcController');
const authMiddleware = require('../middleware/authMiddleware');

router.use(authMiddleware);

router.route('/').get(getDpcs).post(createDpc);
router.route('/:id').put(updateDpc).delete(deleteDpc);

module.exports = router;
