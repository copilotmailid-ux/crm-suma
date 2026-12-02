const Dpc = require('../models/Dpc');

const normalizeDept = (dept) => {
  const up = String(dept || '').trim().toUpperCase();
  return up === 'MECH' ? 'ME' : up;
};

// @desc    Get all Department Placement Coordinators (DPC)
// @route   GET /api/dpc
exports.getDpcs = async (req, res, next) => {
  try {
    const { department, search } = req.query;
    const query = {};

    if (department && department !== 'ALL') {
      query.department = normalizeDept(department);
    }

    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
        { department: { $regex: search, $options: 'i' } },
        { designation: { $regex: search, $options: 'i' } },
      ];
    }

    const dpcs = await Dpc.find(query)
      .populate('facultyId', 'name department facultyCode')
      .sort({ department: 1, name: 1 });

    res.json(dpcs);
  } catch (error) {
    next(error);
  }
};

// @desc    Create a Department Placement Coordinator (DPC)
// @route   POST /api/dpc
exports.createDpc = async (req, res, next) => {
  try {
    const { name, department, email, phone, designation, facultyId, isActive, notes } = req.body;

    if (!name || !department || !email) {
      return res.status(400).json({ message: 'Name, Department, and Email are required' });
    }

    const cleanDept = normalizeDept(department);
    const cleanEmail = String(email).trim().toLowerCase();

    const duplicate = await Dpc.findOne({ department: cleanDept, email: cleanEmail });
    if (duplicate) {
      return res.status(400).json({
        message: `A DPC with email "${cleanEmail}" already exists for ${cleanDept}`,
      });
    }

    const dpc = await Dpc.create({
      name: name.trim(),
      department: cleanDept,
      email: cleanEmail,
      phone: phone ? phone.trim() : '',
      designation: designation ? designation.trim() : 'Department Placement Coordinator (DPC)',
      facultyId: facultyId || null,
      isActive: isActive !== undefined ? Boolean(isActive) : true,
      notes: notes ? notes.trim() : '',
    });

    const populated = await Dpc.findById(dpc._id).populate('facultyId', 'name department facultyCode');
    res.status(201).json(populated);
  } catch (error) {
    next(error);
  }
};

// @desc    Update a Department Placement Coordinator (DPC)
// @route   PUT /api/dpc/:id
exports.updateDpc = async (req, res, next) => {
  try {
    const existing = await Dpc.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ message: 'DPC record not found' });
    }

    const { name, department, email, phone, designation, facultyId, isActive, notes } = req.body;

    const nextDept = department !== undefined ? normalizeDept(department) : existing.department;
    const nextEmail = email !== undefined ? String(email).trim().toLowerCase() : existing.email;

    if (nextDept !== existing.department || nextEmail !== existing.email) {
      const duplicate = await Dpc.findOne({
        department: nextDept,
        email: nextEmail,
        _id: { $ne: existing._id },
      });
      if (duplicate) {
        return res.status(400).json({
          message: `A DPC with email "${nextEmail}" already exists for ${nextDept}`,
        });
      }
    }

    if (name !== undefined) existing.name = name.trim();
    existing.department = nextDept;
    existing.email = nextEmail;
    if (phone !== undefined) existing.phone = phone.trim();
    if (designation !== undefined) existing.designation = designation.trim() || 'Department Placement Coordinator (DPC)';
    if (facultyId !== undefined) existing.facultyId = facultyId || null;
    if (isActive !== undefined) existing.isActive = Boolean(isActive);
    if (notes !== undefined) existing.notes = notes.trim();

    await existing.save();

    const populated = await Dpc.findById(existing._id).populate('facultyId', 'name department facultyCode');
    res.json(populated);
  } catch (error) {
    next(error);
  }
};

// @desc    Delete a Department Placement Coordinator (DPC)
// @route   DELETE /api/dpc/:id
exports.deleteDpc = async (req, res, next) => {
  try {
    const dpc = await Dpc.findByIdAndDelete(req.params.id);
    if (!dpc) {
      return res.status(404).json({ message: 'DPC record not found' });
    }
    res.json({ message: 'DPC removed successfully' });
  } catch (error) {
    next(error);
  }
};
