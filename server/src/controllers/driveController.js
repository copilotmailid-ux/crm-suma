const Drive = require('../models/Drive');
const Company = require('../models/Company');
const Student = require('../models/Student');
const Placement = require('../models/Placement');
const Alumni = require('../models/Alumni');
const { isBatchEligibleForPlacement, getCurrentFinalYearBatch } = require('../utils/batchUtils');
const {
  isEmailConfigured,
  sendRoundShortlistEmail,
  sendFinalSelectionEmail,
  sendOfferLetterEmail,
  sendDrivePublishNotifications,
  resetTransporter,
  sendTestEmail,
} = require('../utils/emailService');

// @desc    Get all company placement drives / requirements
// @route   GET /api/drives
exports.getDrives = async (req, res, next) => {
  try {
    const { search, department, batch, status, visitNumber } = req.query;
    const query = {};

    if (search) {
      query.$or = [
        { companyName: { $regex: search, $options: 'i' } },
        { role: { $regex: search, $options: 'i' } },
        { title: { $regex: search, $options: 'i' } },
      ];
    }

    if (status) query.status = status;
    if (department) query.eligibleDepartments = department;
    if (batch) query.eligibleBatches = batch;
    if (visitNumber) query.visitNumber = Number(visitNumber);

    const drives = await Drive.find(query)
      .populate('companyId', 'name industry website contactPerson contactEmail visits')
      .populate('registeredStudents', 'name rollNumber department cgpa email phone')
      .populate('finalSelectedStudents.studentId', 'name rollNumber department')
      .sort({ driveDate: -1 });

    res.json(drives);
  } catch (error) {
    next(error);
  }
};

// @desc    Get single drive details
// @route   GET /api/drives/:id
exports.getDrive = async (req, res, next) => {
  try {
    const drive = await Drive.findById(req.params.id)
      .populate('companyId')
      .populate('registeredStudents', 'name rollNumber department batch cgpa email phone resumeUrl')
      .populate('rounds.candidates.studentId', 'name rollNumber department batch cgpa email phone resumeUrl')
      .populate('finalSelectedStudents.studentId', 'name rollNumber department batch cgpa email phone')
      .populate('finalSelectedStudents.placementId');

    if (!drive) {
      return res.status(404).json({ message: 'Drive not found' });
    }

    res.json(drive);
  } catch (error) {
    next(error);
  }
};

// @desc    Create new company drive / requirements (Admin)
// @route   POST /api/drives
exports.createDrive = async (req, res, next) => {
  try {
    const {
      companyId,
      companyName,
      title,
      role,
      package: pkg,
      jobLocation,
      eligibleDepartments,
      eligibleBatches,
      minCgpa,
      minTenthMarks,
      minTwelfthMarks,
      maxCurrentArrears,
      maxHistoryArrears,
      driveDate,
      registrationDeadline,
      status,
      jobDescription,
      selectionProcess,
      applicationLink,
    } = req.body;

    let compId = companyId;
    let compName = companyName;

    // If companyId provided, get company name
    if (companyId) {
      const company = await Company.findById(companyId);
      if (company) {
        compName = company.name;
      }
    } else if (companyName) {
      // Find or create company
      let company = await Company.findOne({ name: { $regex: new RegExp(`^${companyName.trim()}$`, 'i') } });
      if (!company) {
        company = await Company.create({
          name: companyName.trim(),
          industry: 'IT / Product',
          description: `Visiting company for ${title || 'Campus Placement'}`,
        });
      }
      compId = company._id;
      compName = company.name;
    }

    if (!compName) {
      return res.status(400).json({ message: 'Company name is required' });
    }

    const dDate = driveDate || new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    const initialSelectionProcess = selectionProcess || 'Round 1: Online Assessment, Round 2: Technical Interview, Round 3: HR Interview';

    // Parse selection process or use roundsList to initialize default rounds
    const rawRounds = Array.isArray(req.body.roundsList) && req.body.roundsList.length > 0
      ? req.body.roundsList
      : initialSelectionProcess.split(',').map((s) => s.trim()).filter(Boolean);

    const roundItems = rawRounds
      .map((item) => {
        if (typeof item === 'object' && item !== null) {
          const name = String(item.name || '').trim();
          let parsedDate = null;
          if (item.date) {
            const d = new Date(item.date);
            if (!isNaN(d.getTime())) parsedDate = d;
          }
          return { name, date: parsedDate };
        }
        return { name: String(item || '').trim(), date: null };
      })
      .filter((r) => Boolean(r.name));

    const initialRounds = roundItems.map((item, idx) => ({
      roundNumber: idx + 1,
      name: item.name.startsWith('Round') ? item.name : `Round ${idx + 1}: ${item.name}`,
      type: idx === 0 ? 'Online Assessment' : idx === roundItems.length - 1 ? 'HR Interview' : 'Technical Interview',
      scheduledDate: item.date || (idx === 0 ? dDate : null),
      venue: jobLocation || 'Campus / Online',
      instructions: idx === 0 ? 'Aptitude & Technical Online Assessment' : '',
      status: idx === 0 ? 'In Progress' : 'Upcoming',
      candidates: [],
    }));

    // Support multiple roles
    let rolesList = [];
    if (Array.isArray(req.body.roles)) {
      rolesList = req.body.roles.map((r) => r.trim()).filter(Boolean);
    } else if (typeof req.body.roles === 'string') {
      rolesList = req.body.roles.split(',').map((r) => r.trim()).filter(Boolean);
    } else if (role) {
      rolesList = role.split(',').map((r) => r.trim()).filter(Boolean);
    }
    const primaryRole = role || (rolesList.length > 0 ? rolesList[0] : 'Software Engineer');

    // Determine visit number (explicitly honors requested visitNumber)
    let visitNum = Number(req.body.visitNumber);
    if (!visitNum || isNaN(visitNum) || visitNum < 1) {
      if (compId) {
        const comp = await Company.findById(compId);
        visitNum = comp?.visits || 1;
      } else {
        visitNum = 1;
      }
    }

    // Keep company visits count and visit history in sync
    if (compId) {
      const comp = await Company.findById(compId);
      if (comp) {
        let vList = Array.isArray(comp.visitsList) ? [...comp.visitsList] : [];
        if (!vList.some((v) => Number(v.visitNumber) === visitNum)) {
          vList.push({
            visitNumber: visitNum,
            contactPerson: comp.contactPerson || '',
            contactRole: comp.contactRole || 'Campus Hiring Lead / HR Manager',
            contactEmail: comp.contactEmail || '',
            contactPhone: comp.contactPhone || '',
            location: comp.location || '',
            description: comp.description || '',
            date: new Date(),
          });
          vList.sort((a, b) => a.visitNumber - b.visitNumber);
        }
        await Company.findByIdAndUpdate(compId, {
          visits: Math.max(comp.visits || 1, visitNum),
          visitsList: vList,
        });
      }
    }

    const drive = await Drive.create({
      companyId: compId,
      companyName: compName,
      title: title || `${compName} Campus Recruitment Drive (Visit ${visitNum})`,
      role: primaryRole,
      roles: rolesList.length > 0 ? rolesList : [primaryRole],
      package: Number(pkg) || 0,
      jobLocation: jobLocation || 'Pan India / Hybrid',
      visitNumber: visitNum,
      eligibleDepartments: eligibleDepartments || ['CSE', 'IT', 'AIDS', 'AIML', 'ECE', 'EEE', 'ME', 'CE'],
      eligibleBatches: eligibleBatches || [getCurrentFinalYearBatch()],
      minCgpa: minCgpa !== undefined ? Number(minCgpa) : 6.0,
      minTenthMarks: minTenthMarks !== undefined ? Number(minTenthMarks) : 60,
      minTwelfthMarks: minTwelfthMarks !== undefined ? Number(minTwelfthMarks) : 60,
      maxCurrentArrears: maxCurrentArrears !== undefined ? Number(maxCurrentArrears) : 0,
      maxHistoryArrears: maxHistoryArrears !== undefined ? Number(maxHistoryArrears) : 2,
      driveDate: dDate,
      registrationDeadline: registrationDeadline || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      status: status || 'Upcoming',
      jobDescription: jobDescription || '',
      selectionProcess: initialSelectionProcess,
      applicationLink: applicationLink || '',
      currentRound: 1,
      rounds: initialRounds.length > 0 ? initialRounds : [
        {
          roundNumber: 1,
          name: 'Round 1: Online Assessment',
          type: 'Online Assessment',
          scheduledDate: dDate,
          venue: jobLocation || 'Campus / Online',
          status: 'In Progress',
          candidates: [],
        },
      ],
    });

    let emailNotification = null;
    try {
      emailNotification = await sendDrivePublishNotifications(drive);
    } catch (emailErr) {
      console.error('[createDrive] Email notification error:', emailErr.message);
      emailNotification = {
        configured: isEmailConfigured(),
        error: emailErr.message,
        staffNotified: 0,
        studentsNotified: 0,
      };
    }

    res.status(201).json({
      message: 'Placement drive created successfully!',
      drive,
      emailNotification,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update company drive requirements (Admin)
// @route   PUT /api/drives/:id
exports.updateDrive = async (req, res, next) => {
  try {
    const drive = await Drive.findById(req.params.id);

    if (!drive) {
      return res.status(404).json({ message: 'Drive not found' });
    }

    if (req.body.roles) {
      const rolesList = Array.isArray(req.body.roles)
        ? req.body.roles.map((r) => String(r).trim()).filter(Boolean)
        : String(req.body.roles).split(',').map((r) => r.trim()).filter(Boolean);
      drive.roles = rolesList;
      if (!req.body.role && rolesList.length > 0) drive.role = rolesList[0];
    }

    if (req.body.roundsList && Array.isArray(req.body.roundsList) && req.body.roundsList.length > 0) {
      const roundItems = req.body.roundsList
        .map((item) => {
          if (typeof item === 'object' && item !== null) {
            const name = String(item.name || '').trim();
            let parsedDate = null;
            if (item.date) {
              const d = new Date(item.date);
              if (!isNaN(d.getTime())) parsedDate = d;
            }
            return { name, date: parsedDate, hasDate: item.date !== undefined };
          }
          return { name: String(item || '').trim(), date: null, hasDate: false };
        })
        .filter((r) => Boolean(r.name));

      const existingRounds = drive.rounds || [];
      const updatedRounds = roundItems.map((item, idx) => {
        const roundNum = idx + 1;
        const existing = existingRounds.find((r) => r.roundNumber === roundNum);
        const displayName = item.name.startsWith('Round') ? item.name : `Round ${roundNum}: ${item.name}`;
        if (existing) {
          existing.name = displayName;
          if (item.hasDate) {
            existing.scheduledDate = item.date;
          }
          return existing;
        }
        return {
          roundNumber: roundNum,
          name: displayName,
          type: idx === 0 ? 'Online Assessment' : idx === roundItems.length - 1 ? 'HR Interview' : 'Technical Interview',
          scheduledDate: item.date || null,
          venue: drive.jobLocation || 'Campus / Online',
          status: idx === 0 ? (drive.status === 'Completed' ? 'Completed' : 'In Progress') : 'Upcoming',
          candidates: [],
        };
      });
      drive.rounds = updatedRounds;
    }

    delete req.body.roundsList;
    delete req.body.rounds;
    Object.assign(drive, req.body);
    await drive.save();

    res.json({
      message: 'Placement drive updated successfully!',
      drive,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete company drive (Admin)
// @route   DELETE /api/drives/:id
exports.deleteDrive = async (req, res, next) => {
  try {
    const drive = await Drive.findById(req.params.id);

    if (!drive) {
      return res.status(404).json({ message: 'Drive not found' });
    }

    await drive.deleteOne();
    res.json({ message: 'Placement drive deleted successfully' });
  } catch (error) {
    next(error);
  }
};

const DEFAULT_DEPARTMENTS = ['CSE', 'IT', 'AIDS', 'AIML', 'ECE', 'EEE', 'ME', 'CE'];

const evaluateStudentEligibility = (student, drive) => {
  const reasons = [];

  if (
    Array.isArray(drive.eligibleDepartments) &&
    drive.eligibleDepartments.length > 0 &&
    !drive.eligibleDepartments.includes(student.department)
  ) {
    reasons.push(`Department (${student.department}) not eligible`);
  }

  if (drive.minCgpa && Number(student.cgpa || 0) < Number(drive.minCgpa)) {
    reasons.push(`Min CGPA ${drive.minCgpa} required (has ${student.cgpa || 0})`);
  }

  if (
    drive.maxCurrentArrears !== undefined &&
    Number(student.currentArrears || 0) > Number(drive.maxCurrentArrears)
  ) {
    reasons.push(`Max ${drive.maxCurrentArrears} arrears allowed (has ${student.currentArrears || 0})`);
  }

  if (drive.minTenthMarks && Number(student.tenthPercentage || 0) < Number(drive.minTenthMarks)) {
    reasons.push(`Min ${drive.minTenthMarks}% in 10th required`);
  }

  if (drive.minTwelfthMarks && Number(student.twelfthPercentage || 0) < Number(drive.minTwelfthMarks)) {
    reasons.push(`Min ${drive.minTwelfthMarks}% in 12th/Diploma required`);
  }

  return { eligible: reasons.length === 0, reasons };
};

const upsertDriveWillingness = (drive, studentId, { status, reason = '', preferredRole = '', declarationAccepted = true }) => {
  if (!drive.willingnessResponses) {
    drive.willingnessResponses = [];
  }
  const sidStr = studentId.toString();
  const now = new Date();
  const existing = drive.willingnessResponses.find(
    (w) => w.studentId && w.studentId.toString() === sidStr
  );

  if (existing) {
    existing.status = status;
    existing.reason = reason;
    existing.preferredRole = preferredRole;
    existing.declarationAccepted = declarationAccepted;
    existing.updatedAt = now;
    if (!existing.submittedAt) existing.submittedAt = now;
    return existing;
  }

  const entry = {
    studentId,
    status,
    reason,
    preferredRole,
    declarationAccepted,
    submittedAt: now,
    updatedAt: now,
  };
  drive.willingnessResponses.push(entry);
  return drive.willingnessResponses[drive.willingnessResponses.length - 1];
};

const syncStudentRegistrationInDrive = (drive, studentId, preferredRole = '') => {
  const sidStr = studentId.toString();
  if (!drive.registeredStudents) drive.registeredStudents = [];
  const alreadyRegistered = drive.registeredStudents.some((id) => id.toString() === sidStr);

  if (!alreadyRegistered) {
    drive.registeredStudents.push(studentId);
  }

  if (preferredRole) {
    if (!drive.registeredRolePreferences) drive.registeredRolePreferences = [];
    const existingPref = drive.registeredRolePreferences.find(
      (p) => p.studentId && p.studentId.toString() === sidStr
    );
    if (existingPref) {
      existingPref.preferredRole = preferredRole;
    } else {
      drive.registeredRolePreferences.push({
        studentId,
        preferredRole,
      });
    }
  }

  if (drive.rounds && drive.rounds.length > 0) {
    const round1 = drive.rounds.find((r) => r.roundNumber === 1);
    if (round1) {
      if (!round1.candidates) round1.candidates = [];
      const inRound1 = round1.candidates.some(
        (c) => c.studentId && c.studentId.toString() === sidStr
      );
      if (!inRound1) {
        round1.candidates.push({
          studentId,
          status: 'pending',
        });
      }
    }
  }
};

const hasEvaluatedRoundProgress = (drive, studentId) => {
  const sidStr = studentId.toString();
  if (
    (drive.finalSelectedStudents || []).some(
      (f) => f.studentId && f.studentId.toString() === sidStr
    )
  ) {
    return true;
  }
  return (drive.rounds || []).some((r) =>
    (r.candidates || []).some((c) => {
      if (!c.studentId || c.studentId.toString() !== sidStr) return false;
      if (r.roundNumber > 1) return true;
      return c.status && c.status !== 'pending';
    })
  );
};

// @desc    Student applies / registers for drive
// @route   POST /api/drives/:id/apply
exports.applyForDrive = async (req, res, next) => {
  try {
    const drive = await Drive.findById(req.params.id);

    if (!drive) {
      return res.status(404).json({ message: 'Drive not found' });
    }

    const student = req.student;

    // Check Eligibility Criteria:
    // 1. Department
    if (!drive.eligibleDepartments.includes(student.department)) {
      return res.status(400).json({
        message: `Your department (${student.department}) is not eligible for this drive. Eligible: ${drive.eligibleDepartments.join(', ')}`,
      });
    }

    // 2. CGPA
    if (student.cgpa < drive.minCgpa) {
      return res.status(400).json({
        message: `Minimum CGPA required is ${drive.minCgpa}. Your CGPA is ${student.cgpa}.`,
      });
    }

    // 3. Current Arrears
    if (student.currentArrears > drive.maxCurrentArrears) {
      return res.status(400).json({
        message: `Maximum live standing arrears allowed is ${drive.maxCurrentArrears}. You currently have ${student.currentArrears}.`,
      });
    }

    // Check if already registered
    const alreadyRegistered = drive.registeredStudents.some(
      (id) => id.toString() === student._id.toString()
    );

    if (alreadyRegistered) {
      return res.status(400).json({ message: 'You have already registered for this placement drive' });
    }

    const prefRole = req.body.preferredRole ? String(req.body.preferredRole).trim() : '';
    syncStudentRegistrationInDrive(drive, student._id, prefRole);
    upsertDriveWillingness(drive, student._id, {
      status: 'willing',
      preferredRole: prefRole,
      declarationAccepted: true,
    });

    await drive.save();

    res.json({
      message: `Successfully registered for ${drive.companyName} placement drive!`,
      registered: true,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get candidates (registered & eligible), rounds pipeline, and final selections (Admin)
// @route   GET /api/drives/:id/candidates
exports.getDriveCandidates = async (req, res, next) => {
  try {
    let drive = await Drive.findById(req.params.id);

    if (!drive) {
      return res.status(404).json({ message: 'Placement drive not found' });
    }

    let shouldSave = false;

    // Auto-initialize rounds if empty
    if (!drive.rounds || drive.rounds.length === 0) {
      const selectionProcess = drive.selectionProcess || 'Round 1: Online Assessment, Round 2: Technical Interview, Round 3: HR Interview';
      const roundNames = selectionProcess
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      drive.rounds = roundNames.map((name, idx) => ({
        roundNumber: idx + 1,
        name: name.startsWith('Round') ? name : `Round ${idx + 1}: ${name}`,
        type: idx === 0 ? 'Online Assessment' : idx === roundNames.length - 1 ? 'HR Interview' : 'Technical Interview',
        scheduledDate: idx === 0 ? drive.driveDate : null,
        venue: drive.jobLocation || 'Campus / Online',
        instructions: idx === 0 ? 'Initial online screening & aptitude assessment' : '',
        status: idx === 0 ? 'In Progress' : 'Upcoming',
        candidates:
          idx === 0
            ? (drive.registeredStudents || [])
                .filter(Boolean)
                .map((sid) => ({
                  studentId: sid,
                  status: 'pending',
                }))
            : [],
      }));

      drive.currentRound = 1;
      shouldSave = true;
    } else {
      // Ensure all registered students are synced into Round 1
      const round1 = drive.rounds.find((r) => r.roundNumber === 1);
      if (round1) {
        if (!round1.candidates) round1.candidates = [];
        const currentCandSet = new Set(
          round1.candidates
            .map((c) => (c.studentId?._id || c.studentId)?.toString())
            .filter(Boolean)
        );
        for (const sid of drive.registeredStudents || []) {
          if (sid && !currentCandSet.has(sid.toString())) {
            round1.candidates.push({
              studentId: sid,
              status: 'pending',
            });
            shouldSave = true;
          }
        }
      }
    }

    if (shouldSave) {
      try {
        await drive.save();
      } catch (saveErr) {
        console.warn('[getDriveCandidates] drive.save warning:', saveErr.message);
      }
    }

    // Fully populate drive
    drive = await Drive.findById(req.params.id)
      .populate('companyId')
      .populate({
        path: 'registeredStudents',
        select:
          'name rollNumber department batch cgpa currentArrears historyOfArrears tenthPercentage twelfthPercentage email phone resumeUrl linkedinUrl careerPreference status',
      })
      .populate({
        path: 'rounds.candidates.studentId',
        select:
          'name rollNumber department batch cgpa currentArrears historyOfArrears tenthPercentage twelfthPercentage email phone resumeUrl linkedinUrl careerPreference status',
      })
      .populate({
        path: 'finalSelectedStudents.studentId',
        select:
          'name rollNumber department batch cgpa currentArrears tenthPercentage twelfthPercentage email phone resumeUrl careerPreference status',
      })
      .populate('finalSelectedStudents.placementId');

    // Build query for all eligible students in the college
    const eligibleQuery = {
      department: {
        $in:
          drive.eligibleDepartments && drive.eligibleDepartments.length > 0
            ? drive.eligibleDepartments
            : ['CSE', 'IT', 'AIDS', 'AIML', 'ECE', 'EEE', 'ME', 'CE'],
      },
      cgpa: { $gte: Number(drive.minCgpa) || 0 },
      currentArrears: { $lte: Number(drive.maxCurrentArrears ?? 0) },
    };

    if (drive.eligibleBatches && drive.eligibleBatches.length > 0) {
      eligibleQuery.batch = { $in: drive.eligibleBatches };
    }

    if (drive.minTenthMarks && Number(drive.minTenthMarks) > 0) {
      eligibleQuery.tenthPercentage = { $gte: Number(drive.minTenthMarks) };
    }

    if (drive.minTwelfthMarks && Number(drive.minTwelfthMarks) > 0) {
      eligibleQuery.twelfthPercentage = { $gte: Number(drive.minTwelfthMarks) };
    }

    const eligibleStudents = await Student.find(eligibleQuery)
      .select(
        'name rollNumber department batch cgpa currentArrears historyOfArrears tenthPercentage twelfthPercentage email phone resumeUrl linkedinUrl careerPreference status'
      )
      .sort({ cgpa: -1 });

    res.json({
      drive,
      rounds: drive.rounds || [],
      currentRound: drive.currentRound || 1,
      finalSelectedStudents: drive.finalSelectedStudents || [],
      registeredStudents: drive.registeredStudents || [],
      registeredCount: (drive.registeredStudents || []).length,
      eligibleStudents: eligibleStudents || [],
      eligibleCount: (eligibleStudents || []).length,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Advance selected candidates to next round (e.g. Round 2, Round 3, ... Round N)
// @route   POST /api/drives/:id/rounds/:roundNumber/advance
exports.advanceRoundCandidates = async (req, res, next) => {
  try {
    const { id, roundNumber } = req.params;
    const currentRNum = Number(roundNumber);
    const {
      selectedStudentIds,
      nextRoundNumber,
      nextRoundName,
      scheduledDate,
      venue,
      instructions,
      sendEmail = true,
      customSubject,
      customMessage,
    } = req.body;

    if (!selectedStudentIds || !Array.isArray(selectedStudentIds) || selectedStudentIds.length === 0) {
      return res.status(400).json({ message: 'Please select at least one student to advance to the next round' });
    }

    const drive = await Drive.findById(id);
    if (!drive) {
      return res.status(404).json({ message: 'Drive not found' });
    }

    const nextRNum = Number(nextRoundNumber) || currentRNum + 1;
    const nextRTitle = nextRoundName?.trim() || `Round ${nextRNum}: Technical Interview`;

    // 1. Update candidates in current round
    const currentRound = drive.rounds.find((r) => r.roundNumber === currentRNum);
    if (currentRound) {
      currentRound.status = 'Completed';
      currentRound.completedAt = new Date();

      const selectedSet = new Set(selectedStudentIds.map(String));
      currentRound.candidates.forEach((cand) => {
        if (selectedSet.has(cand.studentId.toString())) {
          cand.status = 'shortlisted';
        } else if (cand.status === 'pending') {
          cand.status = 'eliminated';
        }
      });
    }

    // 2. Find or create next round
    let nextRound = drive.rounds.find((r) => r.roundNumber === nextRNum);
    if (!nextRound) {
      nextRound = {
        roundNumber: nextRNum,
        name: nextRTitle,
        type: 'Technical Interview',
        scheduledDate: scheduledDate ? new Date(scheduledDate) : null,
        venue: venue || 'Campus Lab / Online',
        instructions: instructions || '',
        status: 'In Progress',
        candidates: selectedStudentIds.map((sid) => ({
          studentId: sid,
          status: 'pending',
          emailSent: false,
        })),
      };
      drive.rounds.push(nextRound);
    } else {
      nextRound.name = nextRTitle;
      if (scheduledDate) nextRound.scheduledDate = new Date(scheduledDate);
      if (venue) nextRound.venue = venue;
      if (instructions !== undefined) nextRound.instructions = instructions;
      nextRound.status = 'In Progress';

      // Merge candidates
      const existingCandIds = new Set(nextRound.candidates.map((c) => c.studentId.toString()));
      selectedStudentIds.forEach((sid) => {
        if (!existingCandIds.has(String(sid))) {
          nextRound.candidates.push({
            studentId: sid,
            status: 'pending',
            emailSent: false,
          });
        }
      });
    }

    drive.currentRound = nextRNum;
    await drive.save();

    // 3. Send emails if requested
    let emailResults = [];
    if (sendEmail) {
      const students = await Student.find({ _id: { $in: selectedStudentIds } });
      const nextRoundObj = drive.rounds.find((r) => r.roundNumber === nextRNum);

      for (const student of students) {
        const sendRes = await sendRoundShortlistEmail({
          student,
          drive,
          roundName: nextRTitle,
          roundNumber: nextRNum,
          scheduledDate: scheduledDate || nextRoundObj?.scheduledDate,
          venue: venue || nextRoundObj?.venue,
          instructions: instructions || nextRoundObj?.instructions,
          customSubject,
          customMessage,
        });

        emailResults.push(sendRes);

        // Mark candidate emailSent
        if (nextRoundObj && sendRes.success) {
          const cand = nextRoundObj.candidates.find(
            (c) => c.studentId.toString() === student._id.toString()
          );
          if (cand) {
            cand.emailSent = true;
            cand.emailSentAt = new Date();
          }
        }
      }

      await drive.save();
    }

    // Refetch populated drive
    const updatedDrive = await Drive.findById(id)
      .populate('companyId')
      .populate({
        path: 'registeredStudents',
        select:
          'name rollNumber department batch cgpa currentArrears historyOfArrears tenthPercentage twelfthPercentage email phone resumeUrl linkedinUrl careerPreference status',
      })
      .populate({
        path: 'rounds.candidates.studentId',
        select:
          'name rollNumber department batch cgpa currentArrears historyOfArrears tenthPercentage twelfthPercentage email phone resumeUrl linkedinUrl careerPreference status',
      })
      .populate({
        path: 'finalSelectedStudents.studentId',
        select: 'name rollNumber department batch cgpa currentArrears email phone resumeUrl careerPreference status',
      })
      .populate('finalSelectedStudents.placementId');

    const successfulEmails = emailResults.filter((e) => e.success).length;

    res.json({
      message: `Successfully advanced ${selectedStudentIds.length} candidate(s) to ${nextRTitle}!${sendEmail ? ` Notification emails sent to ${successfulEmails} candidate(s).` : ''}`,
      drive: updatedDrive,
      emailResults,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Mark selected candidates as eliminated in a specific round
// @route   POST /api/drives/:id/rounds/:roundNumber/eliminate
exports.eliminateRoundCandidates = async (req, res, next) => {
  try {
    const { id, roundNumber } = req.params;
    const { selectedStudentIds, reason, remarks } = req.body;

    if (!selectedStudentIds || !Array.isArray(selectedStudentIds) || selectedStudentIds.length === 0) {
      return res.status(400).json({ message: 'Please select at least one student to eliminate' });
    }

    const drive = await Drive.findById(id);
    if (!drive) {
      return res.status(404).json({ message: 'Drive not found' });
    }

    const currentRound = drive.rounds.find((r) => r.roundNumber === Number(roundNumber));
    if (!currentRound) {
      return res.status(404).json({ message: 'Round not found' });
    }

    const cRNum = Number(roundNumber);
    // Disallow eliminating any candidate who has already been final placed or evaluated beyond 'pending' in a subsequent round
    const lockedStudents = selectedStudentIds.filter((sid) => {
      const sidStr = String(sid);
      const isFinalPlaced = (drive.finalSelectedStudents || []).some(
        (f) => (f.studentId?._id || f.studentId)?.toString() === sidStr
      );
      const hasProgressedInLaterRound = (drive.rounds || []).some(
        (r) =>
          r.roundNumber > cRNum &&
          (r.candidates || []).some(
            (c) =>
              (c.studentId?._id || c.studentId)?.toString() === sidStr &&
              c.status &&
              c.status !== 'pending'
          )
      );
      return isFinalPlaced || hasProgressedInLaterRound;
    });

    if (lockedStudents.length > 0) {
      return res.status(400).json({
        message: 'Cannot eliminate candidate(s) who are already placed or evaluated in a subsequent round.',
      });
    }

    const selectedSet = new Set(selectedStudentIds.map(String));
    let count = 0;
    currentRound.candidates.forEach((cand) => {
      if (selectedSet.has(cand.studentId.toString())) {
        cand.status = 'eliminated';
        if (reason) cand.eliminationReason = reason;
        if (remarks !== undefined) cand.eliminationRemarks = remarks;
        if (reason || remarks) cand.feedback = [reason, remarks].filter(Boolean).join(': ');
        count++;
      }
    });

    // Clean up any subsequent rounds where these eliminated candidates were only 'pending'
    drive.rounds.forEach((r) => {
      if (r.roundNumber > cRNum) {
        r.candidates = r.candidates.filter(
          (c) => !selectedSet.has((c.studentId?._id || c.studentId).toString()) || c.status !== 'pending'
        );
      }
    });

    await drive.save();

    // Refetch populated drive
    const updatedDrive = await Drive.findById(id)
      .populate('companyId')
      .populate({
        path: 'registeredStudents',
        select:
          'name rollNumber department batch cgpa currentArrears historyOfArrears tenthPercentage twelfthPercentage email phone resumeUrl linkedinUrl careerPreference status',
      })
      .populate({
        path: 'rounds.candidates.studentId',
        select:
          'name rollNumber department batch cgpa currentArrears historyOfArrears tenthPercentage twelfthPercentage email phone resumeUrl linkedinUrl careerPreference status',
      })
      .populate({
        path: 'finalSelectedStudents.studentId',
        select: 'name rollNumber department batch cgpa currentArrears email phone resumeUrl careerPreference status',
      })
      .populate('finalSelectedStudents.placementId');

    res.json({
      message: `Marked ${count} candidate(s) as eliminated in Round ${roundNumber}.`,
      drive: updatedDrive,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update candidate round status (pending review, qualified, eliminated)
// @route   POST /api/drives/:id/rounds/:roundNumber/status
// @access  Private (Admin)
exports.updateCandidateRoundStatus = async (req, res, next) => {
  try {
    const { id, roundNumber } = req.params;
    const { selectedStudentIds, status, reason, remarks } = req.body;

    if (!selectedStudentIds || !Array.isArray(selectedStudentIds) || selectedStudentIds.length === 0) {
      return res.status(400).json({ message: 'Please select at least one student' });
    }

    if (!['pending', 'shortlisted', 'eliminated'].includes(status)) {
      return res.status(400).json({ message: 'Invalid status. Must be pending, shortlisted, or eliminated' });
    }

    const drive = await Drive.findById(id);
    if (!drive) {
      return res.status(404).json({ message: 'Drive not found' });
    }

    const currentRound = drive.rounds.find((r) => r.roundNumber === Number(roundNumber));
    if (!currentRound) {
      return res.status(404).json({ message: 'Round not found' });
    }

    const cRNum = Number(roundNumber);
    // Disallow only if candidate has already progressed beyond pending in a subsequent round
    const lockedStudents = selectedStudentIds.filter((sid) => {
      const sidStr = String(sid);
      const hasProgressedInLaterRound = (drive.rounds || []).some(
        (r) =>
          r.roundNumber > cRNum &&
          (r.candidates || []).some(
            (c) =>
              (c.studentId?._id || c.studentId)?.toString() === sidStr &&
              c.status &&
              c.status !== 'pending'
          )
      );
      return hasProgressedInLaterRound;
    });

    if (lockedStudents.length > 0) {
      return res.status(400).json({
        message: 'Cannot edit status for candidate(s) who were already evaluated in a subsequent round.',
      });
    }

    const selectedSet = new Set(selectedStudentIds.map(String));
    let count = 0;

    // If changing to pending or eliminated, revert any placement in finalSelectedStudents
    if (status === 'pending' || status === 'eliminated') {
      const company = await Company.findById(drive.companyId);
      for (const sid of selectedStudentIds) {
        const sidStr = String(sid);
        const finalEntry = (drive.finalSelectedStudents || []).find(
          (f) => (f.studentId?._id || f.studentId)?.toString() === sidStr
        );
        if (finalEntry) {
          if (finalEntry.placementId) {
            await Placement.findByIdAndDelete(finalEntry.placementId);
            await Alumni.deleteMany({ placementId: finalEntry.placementId });
          }
          if (company && company.studentsPlaced > 0) {
            company.studentsPlaced = Math.max(0, company.studentsPlaced - 1);
          }
          const student = await Student.findById(sidStr);
          if (student) {
            const otherPlacements = await Placement.find({ studentId: sidStr });
            if (otherPlacements.length > 0) {
              student.placementId = otherPlacements[0]._id;
              student.status = 'placed';
            } else {
              student.placementId = null;
              student.status = 'unplaced';
            }
            await student.save();
          }
        }
      }
      if (company) await company.save();

      drive.finalSelectedStudents = (drive.finalSelectedStudents || []).filter((f) => {
        const id = f.studentId?._id || f.studentId;
        return !id || !selectedSet.has(id.toString());
      });
    }

    currentRound.candidates.forEach((cand) => {
      if (selectedSet.has(cand.studentId.toString())) {
        cand.status = status;
        if (status === 'eliminated') {
          if (reason) cand.eliminationReason = reason;
          if (remarks !== undefined) cand.eliminationRemarks = remarks;
          cand.feedback = [reason, remarks].filter(Boolean).join(': ');
        } else {
          cand.eliminationReason = '';
          cand.eliminationRemarks = '';
          cand.feedback = '';
        }
        count++;
      }
    });

    // If status changed to eliminated or pending, remove from higher rounds where they were only pending
    if (status === 'eliminated' || status === 'pending') {
      drive.rounds.forEach((r) => {
        if (r.roundNumber > cRNum) {
          r.candidates = r.candidates.filter(
            (c) => !selectedSet.has((c.studentId?._id || c.studentId).toString()) || c.status !== 'pending'
          );
        }
      });
    } else if (status === 'shortlisted') {
      // If a next round already exists, ensure these qualified candidates appear in next round as pending
      const nextRound = drive.rounds.find((r) => r.roundNumber === cRNum + 1);
      if (nextRound) {
        const existingNextSet = new Set(
          nextRound.candidates.map((c) => (c.studentId?._id || c.studentId).toString())
        );
        selectedStudentIds.forEach((sid) => {
          if (!existingNextSet.has(String(sid))) {
            nextRound.candidates.push({
              studentId: sid,
              status: 'pending',
              emailSent: false,
            });
          }
        });
      }
    }

    await drive.save();

    // Refetch populated drive
    const updatedDrive = await Drive.findById(id)
      .populate('companyId')
      .populate({
        path: 'registeredStudents',
        select:
          'name rollNumber department batch cgpa currentArrears historyOfArrears tenthPercentage twelfthPercentage email phone resumeUrl linkedinUrl careerPreference status',
      })
      .populate({
        path: 'rounds.candidates.studentId',
        select:
          'name rollNumber department batch cgpa currentArrears historyOfArrears tenthPercentage twelfthPercentage email phone resumeUrl linkedinUrl careerPreference status',
      })
      .populate({
        path: 'finalSelectedStudents.studentId',
        select: 'name rollNumber department batch cgpa currentArrears email phone resumeUrl careerPreference status',
      })
      .populate('finalSelectedStudents.placementId');

    const statusLabel =
      status === 'shortlisted' ? 'Qualified' : status === 'eliminated' ? 'Eliminated' : 'Pending Review';

    res.json({
      message: `Updated ${count} candidate(s) to ${statusLabel} in Round ${roundNumber}.`,
      drive: updatedDrive,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Revert candidates from final placed to pending review
// @route   POST /api/drives/:id/revert-placed
// @access  Private (Admin)
exports.revertPlacedCandidates = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { selectedStudentIds, roundNumber } = req.body;

    if (!selectedStudentIds || !Array.isArray(selectedStudentIds) || selectedStudentIds.length === 0) {
      return res.status(400).json({ message: 'Please select at least one student' });
    }

    const drive = await Drive.findById(id);
    if (!drive) {
      return res.status(404).json({ message: 'Drive not found' });
    }

    const company = await Company.findById(drive.companyId);
    const selectedSet = new Set(selectedStudentIds.map(String));
    let revertedCount = 0;

    for (const sid of selectedStudentIds) {
      const sidStr = String(sid);
      const finalEntry = (drive.finalSelectedStudents || []).find(
        (f) => (f.studentId?._id || f.studentId)?.toString() === sidStr
      );

      if (finalEntry) {
        const placementId = finalEntry.placementId;
        if (placementId) {
          await Placement.findByIdAndDelete(placementId);
          await Alumni.deleteMany({ placementId });
        }

        if (company && company.studentsPlaced > 0) {
          company.studentsPlaced = Math.max(0, company.studentsPlaced - 1);
        }

        const student = await Student.findById(sidStr);
        if (student) {
          const otherPlacements = await Placement.find({ studentId: sidStr });
          if (otherPlacements.length > 0) {
            student.placementId = otherPlacements[0]._id;
            student.status = 'placed';
          } else {
            student.placementId = null;
            student.status = 'unplaced';
          }
          await student.save();
        }

        revertedCount++;
      }
    }

    drive.finalSelectedStudents = (drive.finalSelectedStudents || []).filter((f) => {
      const id = f.studentId?._id || f.studentId;
      return !id || !selectedSet.has(id.toString());
    });

    if (company) {
      await company.save();
    }

    const targetRoundNum = roundNumber ? Number(roundNumber) : null;
    (drive.rounds || []).forEach((r) => {
      if (!targetRoundNum || r.roundNumber === targetRoundNum) {
        (r.candidates || []).forEach((cand) => {
          const candId = cand.studentId?._id || cand.studentId;
          if (candId && selectedSet.has(candId.toString())) {
            cand.status = 'pending';
          }
        });
      }
    });

    await drive.save();

    const updatedDrive = await Drive.findById(id)
      .populate('companyId')
      .populate({
        path: 'registeredStudents',
        select:
          'name rollNumber department batch cgpa currentArrears historyOfArrears tenthPercentage twelfthPercentage email phone resumeUrl linkedinUrl careerPreference status',
      })
      .populate({
        path: 'rounds.candidates.studentId',
        select:
          'name rollNumber department batch cgpa currentArrears historyOfArrears tenthPercentage twelfthPercentage email phone resumeUrl linkedinUrl careerPreference status',
      })
      .populate({
        path: 'finalSelectedStudents.studentId',
        select: 'name rollNumber department batch cgpa currentArrears email phone resumeUrl careerPreference status',
      })
      .populate('finalSelectedStudents.placementId');

    res.json({
      message: `Successfully switched ${revertedCount || selectedStudentIds.length} candidate(s) to Pending Review.`,
      drive: updatedDrive,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Select candidates for final placement offers at the company
// @route   POST /api/drives/:id/select-final
exports.selectFinalCandidates = async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      selectedStudentIds,
      currentRoundNumber,
      role,
      package: pkg,
      placementDate,
      sendEmail = true,
      customSubject,
      customMessage,
    } = req.body;

    if (!selectedStudentIds || !Array.isArray(selectedStudentIds) || selectedStudentIds.length === 0) {
      return res.status(400).json({ message: 'Please select at least one student for final selection' });
    }

    const drive = await Drive.findById(id);
    if (!drive) {
      return res.status(404).json({ message: 'Drive not found' });
    }

    const company = await Company.findById(drive.companyId);

    const placedRole = role?.trim() || drive.role;
    const placedPackage = Number(pkg) || drive.package;
    const pDate = placementDate ? new Date(placementDate) : new Date();

    const createdPlacements = [];
    const studentsToEmail = [];

    for (const studentId of selectedStudentIds) {
      const student = await Student.findById(studentId);
      if (!student) continue;

      // Third-year and junior students cannot be placed until their final year
      if (!isBatchEligibleForPlacement(student.batch)) {
        continue;
      }

      // Check if already in finalSelectedStudents
      const alreadySelected = drive.finalSelectedStudents.some(
        (f) => f.studentId.toString() === student._id.toString()
      );

      let placementId = student.placementId;

      if (!alreadySelected) {
        // Create placement record
        const placement = await Placement.create({
          studentId: student._id,
          companyId: drive.companyId,
          driveId: drive._id,
          visitNumber: drive.visitNumber || 1,
          role: placedRole,
          package: placedPackage,
          placementDate: pDate,
          offerType: 'on_campus',
          status: 'offered',
        });

        placementId = placement._id;
        createdPlacements.push(placement);

        // Update student status to placed
        student.status = 'placed';
        student.placementId = placement._id;
        await student.save();

        // Increment company placed count
        if (company) {
          company.studentsPlaced = (company.studentsPlaced || 0) + 1;
          await company.save();
        }

        // Create alumni record
        const gradYear = student.batch.includes('-')
          ? student.batch.split('-')[1]
          : student.batch;

        await Alumni.create({
          studentId: student._id,
          placementId: placement._id,
          companyId: drive.companyId,
          currentCompany: drive.companyName,
          currentRole: placedRole,
          graduationYear: gradYear,
          department: student.department,
        });

        drive.finalSelectedStudents.push({
          studentId: student._id,
          role: placedRole,
          package: placedPackage,
          placementDate: pDate,
          placementId: placement._id,
          emailSent: false,
        });
      }

      // Mark candidate as 'selected' in the specified or current round
      if (currentRoundNumber) {
        const round = drive.rounds.find((r) => r.roundNumber === Number(currentRoundNumber));
        if (round) {
          const cand = round.candidates.find(
            (c) => c.studentId.toString() === student._id.toString()
          );
          if (cand) cand.status = 'selected';
        }
      }

      studentsToEmail.push(student);
    }

    // If drive status was Ongoing, and final candidates selected, consider marking completed if desired
    await drive.save();

    // Send emails if requested
    let emailResults = [];
    if (sendEmail) {
      for (const student of studentsToEmail) {
        const sendRes = await sendFinalSelectionEmail({
          student,
          drive,
          role: placedRole,
          package: placedPackage,
          customSubject,
          customMessage,
        });

        emailResults.push(sendRes);

        if (sendRes.success) {
          const finalItem = drive.finalSelectedStudents.find(
            (f) => f.studentId.toString() === student._id.toString()
          );
          if (finalItem) {
            finalItem.emailSent = true;
            finalItem.emailSentAt = new Date();
          }
        }
      }

      await drive.save();
    }

    // Refetch populated drive
    const updatedDrive = await Drive.findById(id)
      .populate('companyId')
      .populate({
        path: 'registeredStudents',
        select:
          'name rollNumber department batch cgpa currentArrears historyOfArrears tenthPercentage twelfthPercentage email phone resumeUrl linkedinUrl careerPreference status',
      })
      .populate({
        path: 'rounds.candidates.studentId',
        select:
          'name rollNumber department batch cgpa currentArrears historyOfArrears tenthPercentage twelfthPercentage email phone resumeUrl linkedinUrl careerPreference status',
      })
      .populate({
        path: 'finalSelectedStudents.studentId',
        select: 'name rollNumber department batch cgpa currentArrears email phone resumeUrl careerPreference status',
      })
      .populate('finalSelectedStudents.placementId');

    const successfulEmails = emailResults.filter((e) => e.success).length;

    res.json({
      message: `🎉 Successfully selected ${selectedStudentIds.length} student(s) for ${drive.companyName}! Official placement records generated.${sendEmail ? ` Offer congratulation emails sent to ${successfulEmails} student(s).` : ''}`,
      drive: updatedDrive,
      emailResults,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Add or update a recruitment round for a drive (Admin)
// @route   POST /api/drives/:id/rounds
exports.addOrUpdateRound = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { roundNumber, name, type, scheduledDate, venue, instructions, status } = req.body;

    const drive = await Drive.findById(id);
    if (!drive) {
      return res.status(404).json({ message: 'Drive not found' });
    }

    const rNum = Number(roundNumber) || drive.rounds.length + 1;
    let round = drive.rounds.find((r) => r.roundNumber === rNum);

    if (round) {
      if (name) round.name = name;
      if (type) round.type = type;
      if (scheduledDate !== undefined) round.scheduledDate = scheduledDate ? new Date(scheduledDate) : null;
      if (venue) round.venue = venue;
      if (instructions !== undefined) round.instructions = instructions;
      if (status) round.status = status;
    } else {
      round = {
        roundNumber: rNum,
        name: name || `Round ${rNum}`,
        type: type || 'Technical Interview',
        scheduledDate: scheduledDate ? new Date(scheduledDate) : null,
        venue: venue || 'Campus / Online',
        instructions: instructions || '',
        status: status || 'Upcoming',
        candidates: [],
      };
      drive.rounds.push(round);
    }

    await drive.save();

    res.json({
      message: `Round ${rNum} (${round.name}) configured successfully`,
      round,
      drive,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Send custom email to selected candidates or round participants
// @route   POST /api/drives/:id/rounds/:roundNumber/send-email
exports.sendCustomRoundEmail = async (req, res, next) => {
  try {
    const { id, roundNumber } = req.params;
    const { studentIds, subject, message: customMessage } = req.body;

    const drive = await Drive.findById(id);
    if (!drive) {
      return res.status(404).json({ message: 'Drive not found' });
    }

    const round = drive.rounds.find((r) => r.roundNumber === Number(roundNumber));
    if (!round) {
      return res.status(404).json({ message: 'Round not found' });
    }

    const targetStudentIds =
      studentIds && studentIds.length > 0
        ? studentIds
        : round.candidates.map((c) => c.studentId);

    const students = await Student.find({ _id: { $in: targetStudentIds } });

    const emailResults = [];
    for (const student of students) {
      const result = await sendRoundShortlistEmail({
        student,
        drive,
        roundName: round.name,
        roundNumber: round.roundNumber,
        scheduledDate: round.scheduledDate,
        venue: round.venue,
        instructions: round.instructions,
        customSubject: subject,
        customMessage,
      });
      emailResults.push(result);
    }

    res.json({
      message: `Sent emails to ${emailResults.filter((e) => e.success).length} candidate(s)`,
      emailResults,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Resend round invitation email to candidate(s)
// @route   POST /api/drives/:id/rounds/:roundNumber/resend-email
exports.resendRoundEmail = async (req, res, next) => {
  try {
    const { id, roundNumber } = req.params;
    const { studentIds, customSubject, customMessage } = req.body;

    if (!studentIds || !Array.isArray(studentIds) || studentIds.length === 0) {
      return res.status(400).json({ message: 'Please specify at least one student to resend email' });
    }

    const drive = await Drive.findById(id);
    if (!drive) {
      return res.status(404).json({ message: 'Drive not found' });
    }

    const round = drive.rounds.find((r) => r.roundNumber === Number(roundNumber));
    if (!round) {
      return res.status(404).json({ message: 'Round not found' });
    }

    const students = await Student.find({ _id: { $in: studentIds } });
    if (students.length === 0) {
      return res.status(404).json({ message: 'Students not found' });
    }

    const emailResults = [];
    for (const student of students) {
      const sendRes = await sendRoundShortlistEmail({
        student,
        drive,
        roundName: round.name,
        roundNumber: round.roundNumber,
        scheduledDate: round.scheduledDate,
        venue: round.venue,
        instructions: round.instructions,
        customSubject,
        customMessage,
      });

      emailResults.push(sendRes);

      if (sendRes.success) {
        const cand = round.candidates.find(
          (c) => c.studentId.toString() === student._id.toString()
        );
        if (cand) {
          cand.emailSent = true;
          cand.emailSentAt = new Date();
        }
      }
    }

    await drive.save();

    const isConfigured = Boolean(
      (process.env.EMAILJS_SERVICE_ID && (process.env.EMAILJS_PUBLIC_KEY || process.env.EMAILJS_USER_ID)) ||
      (process.env.GMAIL_USER && (process.env.GMAIL_PASS || process.env.GMAIL_APP_PASSWORD)) ||
      (process.env.SMTP_HOST && process.env.SMTP_USER)
    );

    const anyUnconfigured = emailResults.some((e) => e.notConfigured);
    const failedEmails = emailResults.filter((e) => !e.success && !e.notConfigured);
    const successCount = emailResults.filter((e) => e.success).length;

    if (!isConfigured || anyUnconfigured) {
      return res.status(400).json({
        success: false,
        notConfigured: true,
        message: failedEmails[0]?.error || 'Email service not configured in server/.env',
        emailResults,
      });
    }

    if (failedEmails.length > 0 && successCount === 0) {
      return res.status(400).json({
        success: false,
        message: failedEmails[0]?.error || failedEmails[0]?.message || 'Email delivery failed.',
        emailResults,
      });
    }

    res.json({
      success: true,
      message: `Successfully delivered invitation email to ${successCount} student(s)!`,
      emailResults,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Resend final placement offer congratulations email
// @route   POST /api/drives/:id/resend-offer-email
exports.resendOfferEmail = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { studentIds, customSubject, customMessage } = req.body;

    if (!studentIds || !Array.isArray(studentIds) || studentIds.length === 0) {
      return res.status(400).json({ message: 'Please specify at least one student' });
    }

    const drive = await Drive.findById(id);
    if (!drive) {
      return res.status(404).json({ message: 'Placement drive not found' });
    }

    const students = await Student.find({ _id: { $in: studentIds } });
    const emailResults = [];

    for (const student of students) {
      const finalEntry = drive.finalSelectedStudents.find(
        (f) => f.studentId.toString() === student._id.toString()
      );
      const existingOfferUrl = finalEntry?.offerLetterUrl || student.offerLetterUrl || '';
      const existingOfferName = finalEntry?.offerLetterName || student.offerLetterName || '';

      const sendRes = existingOfferUrl
        ? await sendOfferLetterEmail({
            student,
            drive,
            role: finalEntry?.role || drive.role,
            package: finalEntry?.package || drive.package,
            offerLetterName: existingOfferName,
            offerLetterUrl: existingOfferUrl,
            customSubject,
            customMessage,
          })
        : await sendFinalSelectionEmail({
            student,
            drive,
            role: finalEntry?.role || drive.role,
            package: finalEntry?.package || drive.package,
            customSubject,
            customMessage,
          });

      emailResults.push(sendRes);

      if (sendRes.success && finalEntry) {
        finalEntry.emailSent = true;
        finalEntry.emailSentAt = new Date();
      }
    }

    await drive.save();

    const isConfigured = Boolean(
      (process.env.EMAILJS_SERVICE_ID && (process.env.EMAILJS_PUBLIC_KEY || process.env.EMAILJS_USER_ID)) ||
      (process.env.GMAIL_USER && (process.env.GMAIL_PASS || process.env.GMAIL_APP_PASSWORD)) ||
      (process.env.SMTP_HOST && process.env.SMTP_USER)
    );

    const anyUnconfigured = emailResults.some((e) => e.notConfigured);
    const failedEmails = emailResults.filter((e) => !e.success && !e.notConfigured);
    const successCount = emailResults.filter((e) => e.success).length;

    if (!isConfigured || anyUnconfigured) {
      return res.status(400).json({
        success: false,
        notConfigured: true,
        message: failedEmails[0]?.error || 'Email service credentials not configured in server/.env',
        emailResults,
      });
    }

    if (failedEmails.length > 0 && successCount === 0) {
      return res.status(400).json({
        success: false,
        message: failedEmails[0]?.error || failedEmails[0]?.message || 'Failed to deliver offer email.',
        emailResults,
      });
    }

    res.json({
      success: true,
      message: `Successfully delivered offer congratulations email to ${successCount} student(s)!`,
      emailResults,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get email configuration status
// @route   GET /api/drives/email-config
exports.getEmailConfig = async (req, res, next) => {
  try {
    const rawGmailPass = process.env.GMAIL_PASS || process.env.GMAIL_APP_PASSWORD;
    const hasGmail = Boolean(process.env.GMAIL_USER && rawGmailPass && rawGmailPass.replace(/\s+/g, ''));
    const hasSmtp = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER);
    const hasEmailJs = Boolean(
      process.env.EMAILJS_SERVICE_ID &&
      process.env.EMAILJS_TEMPLATE_ID &&
      (process.env.EMAILJS_PUBLIC_KEY || process.env.EMAILJS_USER_ID)
    );

    res.json({
      configured: hasGmail || hasSmtp || hasEmailJs,
      service: hasEmailJs ? 'EmailJS' : hasGmail ? 'Gmail' : hasSmtp ? 'Custom SMTP' : 'Unconfigured',
      senderEmail: process.env.GMAIL_USER || process.env.SMTP_USER || process.env.EMAIL_FROM || '',
      smtpHost: process.env.SMTP_HOST || '',
      smtpPort: process.env.SMTP_PORT || '',
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Save email configuration and send test email
// @route   POST /api/drives/email-config
exports.saveEmailConfig = async (req, res, next) => {
  try {
    const { gmailUser, gmailPass, smtpHost, smtpPort, smtpUser, smtpPass, emailFrom, testRecipient } = req.body;

    const fs = require('fs');
    const path = require('path');
    const envPath = path.resolve(__dirname, '../../.env');

    let envContent = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';

    const setEnvKey = (key, val) => {
      const regex = new RegExp(`^${key}=.*$`, 'm');
      if (val !== undefined && val !== null && val !== '') {
        if (regex.test(envContent)) {
          envContent = envContent.replace(regex, `${key}=${val}`);
        } else {
          envContent += `\n${key}=${val}`;
        }
        process.env[key] = val;
      } else if (regex.test(envContent)) {
        envContent = envContent.replace(regex, `${key}=`);
        delete process.env[key];
      }
    };

    if (gmailUser !== undefined) setEnvKey('GMAIL_USER', gmailUser.trim());
    if (gmailPass !== undefined) {
      const cleanedPass = gmailPass.trim().replace(/\s+/g, '');
      setEnvKey('GMAIL_PASS', cleanedPass);
      setEnvKey('GMAIL_APP_PASSWORD', cleanedPass);
    }
    if (smtpHost !== undefined) setEnvKey('SMTP_HOST', smtpHost.trim());
    if (smtpPort !== undefined) setEnvKey('SMTP_PORT', smtpPort.trim());
    if (smtpUser !== undefined) setEnvKey('SMTP_USER', smtpUser.trim());
    if (smtpPass !== undefined) setEnvKey('SMTP_PASS', smtpPass.trim());
    if (emailFrom !== undefined) setEnvKey('EMAIL_FROM', emailFrom.trim());

    fs.writeFileSync(envPath, envContent.trim() + '\n', 'utf8');

    // Reset transporter cache
    resetTransporter();

    let testResult = null;
    if (testRecipient && testRecipient.trim()) {
      testResult = await sendTestEmail(testRecipient.trim());
    }

    if (testResult && !testResult.success) {
      return res.status(400).json({
        message: `Gmail test verification failed: ${testResult.error || 'Authentication failed'}. Please verify your Gmail address and 16-character Google App Password.`,
        testResult,
      });
    }

    res.json({
      message: testResult?.success
        ? `✅ Email settings saved and test email successfully delivered to ${testRecipient.trim()}!`
        : '✅ Email configuration saved successfully!',
      testResult,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Upload or import offer letter directly for a student on a drive (and optionally email student)
// @route   POST /api/drives/:id/offer-letter
exports.uploadDriveOfferLetter = async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      studentId,
      offerLetterUrl,
      offerLetterName,
      sendEmail = true,
      customSubject,
      customMessage,
    } = req.body;

    if (!studentId || !offerLetterUrl) {
      return res.status(400).json({ message: 'studentId and offerLetterUrl are required' });
    }

    const drive = await Drive.findById(id);
    if (!drive) {
      return res.status(404).json({ message: 'Drive not found' });
    }

    const student = await Student.findById(studentId);
    if (!student) {
      return res.status(404).json({ message: 'Student not found' });
    }

    const now = new Date();
    const fileName = offerLetterName || `${drive.companyName}_Offer_Letter_${student.rollNumber}.pdf`;

    // 1. Update in drive.finalSelectedStudents
    let finalItem = (drive.finalSelectedStudents || []).find(
      (f) => f.studentId && f.studentId.toString() === student._id.toString()
    );

    if (finalItem) {
      finalItem.offerLetterUrl = offerLetterUrl;
      finalItem.offerLetterName = fileName;
      finalItem.offerLetterUploadedAt = now;
    } else {
      drive.finalSelectedStudents.push({
        studentId: student._id,
        role: drive.role,
        package: drive.package,
        placementDate: now,
        placementId: student.placementId || null,
        emailSent: false,
        offerLetterUrl,
        offerLetterName: fileName,
        offerLetterUploadedAt: now,
      });
      finalItem = drive.finalSelectedStudents[drive.finalSelectedStudents.length - 1];
    }

    await drive.save();

    // 2. Also update Student record
    student.offerLetterUrl = offerLetterUrl;
    student.offerLetterName = fileName;
    student.offerLetterUploadedAt = now;
    await student.save();

    // 3. Also update Placement record if exists
    if (student.placementId) {
      await Placement.findByIdAndUpdate(student.placementId, {
        offerLetterUrl,
        offerLetterName: fileName,
        offerLetterUploadedAt: now,
      });
    }

    // 4. Send Offer Letter notification email if requested
    let emailResult = null;
    if (sendEmail && student.email) {
      emailResult = await sendOfferLetterEmail({
        student,
        drive,
        role: finalItem?.role || drive.role,
        package: finalItem?.package || drive.package,
        offerLetterName: fileName,
        offerLetterUrl,
        customSubject,
        customMessage,
      });

      if (emailResult?.success && finalItem) {
        finalItem.emailSent = true;
        finalItem.emailSentAt = new Date();
        await drive.save();
      }
    }

    const mailMsg = sendEmail
      ? emailResult?.success
        ? ` and emailed to ${student.email}`
        : ` (saved to Student Dashboard; email note: ${emailResult?.error || 'not sent'})`
      : '';

    res.json({
      message: `Offer letter published to ${student.name}'s Student Dashboard${mailMsg}!`,
      offerLetter: {
        url: offerLetterUrl,
        name: fileName,
        uploadedAt: now,
      },
      emailResult,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Student submits or updates willingness for a placement drive
// @route   POST /api/drives/:id/willingness
exports.submitDriveWillingness = async (req, res, next) => {
  try {
    const drive = await Drive.findById(req.params.id);
    if (!drive) {
      return res.status(404).json({ message: 'Placement drive not found' });
    }

    if (drive.status === 'Cancelled') {
      return res.status(400).json({ message: 'This placement drive has been cancelled.' });
    }

    const student = req.student;
    const { status, reason = '', preferredRole = '', declarationAccepted } = req.body;

    if (!['willing', 'not_willing'].includes(status)) {
      return res.status(400).json({ message: 'Willingness status must be either willing or not_willing' });
    }

    const eligibility = evaluateStudentEligibility(student, drive);
    if (!eligibility.eligible) {
      return res.status(400).json({
        message: `Only eligible students can submit willingness for this drive: ${eligibility.reasons.join(' • ')}`,
      });
    }

    const cleanReason = String(reason || '').trim();
    const cleanRole = String(preferredRole || '').trim();

    if (status === 'willing') {
      if (declarationAccepted === false) {
        return res.status(400).json({
          message: 'Please accept the placement willingness declaration before submitting.',
        });
      }

      const entry = upsertDriveWillingness(drive, student._id, {
        status: 'willing',
        reason: cleanReason,
        preferredRole: cleanRole,
        declarationAccepted: true,
      });
      syncStudentRegistrationInDrive(drive, student._id, cleanRole);
      await drive.save();

      return res.json({
        message: `Willingness confirmed for ${drive.companyName} drive!`,
        willingness: entry,
        registered: true,
      });
    }

    // status === 'not_willing'
    if (!cleanReason) {
      return res.status(400).json({
        message: 'Please provide a reason when marking Not Willing.',
      });
    }

    if (hasEvaluatedRoundProgress(drive, student._id)) {
      return res.status(400).json({
        message: 'You have already progressed in selection rounds for this drive and cannot change to Not Willing.',
      });
    }

    const entry = upsertDriveWillingness(drive, student._id, {
      status: 'not_willing',
      reason: cleanReason,
      preferredRole: '',
      declarationAccepted: declarationAccepted !== false,
    });

    // Cleanly withdraw pending registration if student changed from willing/applied to not_willing
    const sidStr = student._id.toString();
    drive.registeredStudents = (drive.registeredStudents || []).filter(
      (id) => id.toString() !== sidStr
    );
    drive.registeredRolePreferences = (drive.registeredRolePreferences || []).filter(
      (p) => p.studentId && p.studentId.toString() !== sidStr
    );
    const round1 = (drive.rounds || []).find((r) => r.roundNumber === 1);
    if (round1 && Array.isArray(round1.candidates)) {
      round1.candidates = round1.candidates.filter(
        (c) => !(c.studentId && c.studentId.toString() === sidStr && c.status === 'pending')
      );
    }

    await drive.save();

    return res.json({
      message: `Not Willing status recorded for ${drive.companyName} drive.`,
      willingness: entry,
      registered: false,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get department-wise willingness report for a placement drive (Admin)
// @route   GET /api/drives/:id/willingness
exports.getDriveWillingnessReport = async (req, res, next) => {
  try {
    if (req.userRole !== 'admin') {
      return res.status(403).json({ message: 'Admin access required to view willingness reports' });
    }

    const drive = await Drive.findById(req.params.id).populate('companyId', 'name industry website location');
    if (!drive) {
      return res.status(404).json({ message: 'Placement drive not found' });
    }

    const { department = 'ALL', batch = 'ALL', status = 'ALL', eligibleOnly = 'true', search = '' } = req.query;

    const baseDepartments =
      Array.isArray(drive.eligibleDepartments) && drive.eligibleDepartments.length > 0
        ? drive.eligibleDepartments
        : DEFAULT_DEPARTMENTS;

    // Build lookup maps for willingness and registration
    const willingnessMap = new Map();
    (drive.willingnessResponses || []).forEach((w) => {
      if (w.studentId) {
        willingnessMap.set(w.studentId.toString(), w);
      }
    });

    const registeredSet = new Set(
      (drive.registeredStudents || []).map((id) => id.toString()).filter(Boolean)
    );

    const rolePrefMap = new Map();
    (drive.registeredRolePreferences || []).forEach((p) => {
      if (p.studentId) rolePrefMap.set(p.studentId.toString(), p.preferredRole || '');
    });

    // Query students in eligible departments (plus any students who already responded)
    const respondedIds = Array.from(
      new Set([...willingnessMap.keys(), ...registeredSet])
    );

    const studentQuery = {
      $or: [
        { department: { $in: baseDepartments } },
        ...(respondedIds.length > 0 ? [{ _id: { $in: respondedIds } }] : []),
      ],
    };

    if (batch && batch !== 'ALL') {
      studentQuery.batch = batch;
    }

    const students = await Student.find(studentQuery)
      .select(
        'name rollNumber department batch cgpa currentArrears historyOfArrears tenthPercentage twelfthPercentage email phone careerPreference status'
      )
      .sort({ department: 1, rollNumber: 1 });

    // Combine student data with willingness & eligibility
    const allCombined = students.map((student) => {
      const sid = student._id.toString();
      const eligibility = evaluateStudentEligibility(student, drive);
      const explicitWillingness = willingnessMap.get(sid);
      const isRegistered = registeredSet.has(sid);

      let willingnessStatus = 'pending';
      let reason = '';
      let preferredRole = rolePrefMap.get(sid) || '';
      let declarationAccepted = false;
      let submittedAt = null;
      let updatedAt = null;

      if (explicitWillingness) {
        willingnessStatus = explicitWillingness.status;
        reason = explicitWillingness.reason || '';
        preferredRole = explicitWillingness.preferredRole || preferredRole;
        declarationAccepted = Boolean(explicitWillingness.declarationAccepted);
        submittedAt = explicitWillingness.submittedAt || null;
        updatedAt = explicitWillingness.updatedAt || null;
      } else if (isRegistered) {
        willingnessStatus = 'willing';
        reason = 'Registered via Student Portal';
        declarationAccepted = true;
        submittedAt = drive.updatedAt || drive.createdAt;
        updatedAt = drive.updatedAt || drive.createdAt;
      }

      return {
        _id: student._id,
        name: student.name,
        rollNumber: student.rollNumber,
        department: student.department,
        batch: student.batch,
        cgpa: student.cgpa || 0,
        currentArrears: student.currentArrears || 0,
        historyOfArrears: student.historyOfArrears || 0,
        tenthPercentage: student.tenthPercentage || 0,
        twelfthPercentage: student.twelfthPercentage || 0,
        email: student.email,
        phone: student.phone || '',
        careerPreference: student.careerPreference || 'Placement',
        placementStatus: student.status || 'not_placed',
        isEligible: eligibility.eligible,
        ineligibleReasons: eligibility.reasons,
        isRegistered,
        willingnessStatus,
        reason,
        preferredRole,
        declarationAccepted,
        submittedAt,
        updatedAt,
      };
    });

    // Compute department-wise summary across all eligible/represented departments for the selected batch
    const deptBuckets = new Map();
    baseDepartments.forEach((dept) => {
      deptBuckets.set(dept, {
        department: dept,
        totalStudents: 0,
        eligibleCount: 0,
        willingCount: 0,
        notWillingCount: 0,
        pendingCount: 0,
      });
    });

    const summarySource = eligibleOnly === 'true'
      ? allCombined.filter((r) => r.isEligible)
      : allCombined;

    summarySource.forEach((rec) => {
      if (!deptBuckets.has(rec.department)) {
        deptBuckets.set(rec.department, {
          department: rec.department,
          totalStudents: 0,
          eligibleCount: 0,
          willingCount: 0,
          notWillingCount: 0,
          pendingCount: 0,
        });
      }
      const bucket = deptBuckets.get(rec.department);
      bucket.totalStudents += 1;
      if (rec.isEligible) bucket.eligibleCount += 1;
      if (rec.willingnessStatus === 'willing') bucket.willingCount += 1;
      else if (rec.willingnessStatus === 'not_willing') bucket.notWillingCount += 1;
      else bucket.pendingCount += 1;
    });

    const deptSummary = Array.from(deptBuckets.values()).map((b) => {
      const responded = b.willingCount + b.notWillingCount;
      return {
        ...b,
        respondedCount: responded,
        responseRate: b.totalStudents > 0 ? Math.round((responded / b.totalStudents) * 100) : 0,
      };
    });

    // Filter records according to query params
    let filtered = allCombined;
    if (department && department !== 'ALL') {
      filtered = filtered.filter((r) => r.department === department);
    }
    if (eligibleOnly === 'true') {
      filtered = filtered.filter((r) => r.isEligible);
    }
    if (status && status !== 'ALL') {
      filtered = filtered.filter((r) => r.willingnessStatus === status);
    }
    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      filtered = filtered.filter(
        (r) =>
          r.name?.toLowerCase().includes(q) ||
          r.rollNumber?.toLowerCase().includes(q) ||
          r.email?.toLowerCase().includes(q) ||
          r.reason?.toLowerCase().includes(q)
      );
    }

    const stats = {
      totalStudents: filtered.length,
      eligibleCount: filtered.filter((r) => r.isEligible).length,
      willingCount: filtered.filter((r) => r.willingnessStatus === 'willing').length,
      notWillingCount: filtered.filter((r) => r.willingnessStatus === 'not_willing').length,
      pendingCount: filtered.filter((r) => r.willingnessStatus === 'pending').length,
    };

    res.json({
      drive: {
        _id: drive._id,
        companyName: drive.companyName,
        title: drive.title,
        role: drive.role,
        roles: drive.roles || [],
        package: drive.package,
        jobLocation: drive.jobLocation,
        driveDate: drive.driveDate,
        registrationDeadline: drive.registrationDeadline,
        status: drive.status,
        visitNumber: drive.visitNumber || 1,
        minCgpa: drive.minCgpa,
        maxCurrentArrears: drive.maxCurrentArrears,
        minTenthMarks: drive.minTenthMarks,
        minTwelfthMarks: drive.minTwelfthMarks,
        eligibleDepartments: baseDepartments,
        eligibleBatches: drive.eligibleBatches || [],
      },
      stats,
      deptSummary,
      records: filtered,
    });
  } catch (error) {
    next(error);
  }
};

