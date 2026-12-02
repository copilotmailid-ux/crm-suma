const PlacementEvent = require('../models/PlacementEvent');
const Student = require('../models/Student');
const { getCurrentFinalYearBatch } = require('../utils/batchUtils');
const { computeEventStatus } = require('../utils/eventUtils');

// @desc    Get all placement events
// @route   GET /api/events
// @access  Private (Admin)
const getEvents = async (req, res, next) => {
  try {
    const { status, department, search, eventType } = req.query;

    const baseQuery = {};

    if (eventType && eventType !== 'all') {
      baseQuery.eventType = eventType;
    }

    if (department && department !== 'ALL') {
      baseQuery.departments = { $in: [department] };
    }

    if (search) {
      baseQuery.$or = [
        { title: { $regex: search, $options: 'i' } },
        { chiefGuest: { $regex: search, $options: 'i' } },
        { venue: { $regex: search, $options: 'i' } },
        { chiefGuestCompany: { $regex: search, $options: 'i' } },
      ];
    }

    const events = await PlacementEvent.find(baseQuery);
    const now = new Date();

    // Auto-update event status according to event date/time and sync with database
    for (const ev of events) {
      const calculatedStatus = computeEventStatus(ev, now);
      if (calculatedStatus !== ev.status) {
        ev.status = calculatedStatus;
        await PlacementEvent.updateOne({ _id: ev._id }, { $set: { status: calculatedStatus } });
      }
    }

    // Filter by status if requested
    const filteredEvents = (status && status !== 'all')
      ? events.filter((e) => e.status === status)
      : events;

    // Arrange in proper date-wise order:
    // 1. Ongoing on top (earliest starting session first)
    // 2. Upcoming next (chronological date-wise: closest upcoming date first)
    // 3. Completed down (most recently completed date first)
    // 4. Cancelled at the very bottom
    const statusPriority = {
      'Ongoing': 1,
      'Upcoming': 2,
      'Completed': 3,
      'Cancelled': 4,
    };

    const sortedEvents = filteredEvents.sort((a, b) => {
      const pA = statusPriority[a.status] || 99;
      const pB = statusPriority[b.status] || 99;

      if (pA !== pB) {
        return pA - pB;
      }

      const dateA = new Date(a.eventDate || a.createdAt || 0).getTime();
      const dateB = new Date(b.eventDate || b.createdAt || 0).getTime();

      // Completed & Cancelled: most recently completed date first (descending)
      if (pA >= 3) {
        return dateB - dateA;
      }

      // Ongoing & Upcoming: earliest/nearest date first (chronological ascending)
      return dateA - dateB;
    });

    // For Upcoming events, attendance is not started yet (all records are None / Registered)
    sortedEvents.forEach((ev) => {
      if (ev.status === 'Upcoming' && ev.attendance) {
        ev.attendance.forEach((att) => {
          att.status = 'Registered';
          att.markedAt = null;
        });
      }
    });

    res.json({
      success: true,
      count: sortedEvents.length,
      data: sortedEvents,
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Get single event by ID
// @route   GET /api/events/:id
// @access  Private (Admin)
const getEventById = async (req, res, next) => {
  try {
    const event = await PlacementEvent.findById(req.params.id);
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' });
    }

    // Auto-update event status according to event date/time
    const now = new Date();
    const calculatedStatus = computeEventStatus(event, now);
    if (calculatedStatus !== event.status) {
      event.status = calculatedStatus;
      await PlacementEvent.updateOne({ _id: event._id }, { $set: { status: calculatedStatus } });
    }

    // For Upcoming events, attendance is not started yet
    if (event.status === 'Upcoming' && event.attendance) {
      event.attendance.forEach((att) => {
        att.status = 'Registered';
        att.markedAt = null;
      });
    }

    res.json({
      success: true,
      data: event,
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Create new upcoming placement event
// @route   POST /api/events
// @access  Private (Admin)
const createEvent = async (req, res, next) => {
  try {
    const {
      title,
      chiefGuest,
      chiefGuestDesignation,
      chiefGuestCompany,
      chiefGuestEmail,
      chiefGuestPhone,
      chiefGuestBio,
      chiefGuestLinkedin,
      prerequisites,
      registrationDeadline,
      eventDate,
      endDate,
      isMultiDay,
      durationDays,
      scheduleType,
      dailyTimingNote,
      startTime,
      endTime,
      venue,
      departments,
      eligibleBatches,
      eventType,
      status,
      description,
      maxParticipants,
      autoRegisterEligible,
    } = req.body;

    const parsedEventDate = eventDate ? new Date(eventDate) : new Date();
    const parsedEndDate = endDate ? new Date(endDate) : null;
    const computedIsMultiDay = Boolean(isMultiDay || (parsedEndDate && parsedEndDate > parsedEventDate));
    const computedDurationDays = computedIsMultiDay && parsedEndDate
      ? Math.max(1, Math.round((parsedEndDate - parsedEventDate) / (1000 * 60 * 60 * 24)) + 1)
      : (durationDays ? Number(durationDays) : 1);

    const initialStatus = status === 'Cancelled'
      ? 'Cancelled'
      : computeEventStatus({
          eventDate: parsedEventDate,
          endDate: parsedEndDate,
          isMultiDay: computedIsMultiDay,
          startTime: startTime || '10:00 AM',
          endTime: endTime || '01:00 PM',
          status,
        }, new Date());

    const newEvent = new PlacementEvent({
      title,
      chiefGuest,
      chiefGuestDesignation,
      chiefGuestCompany,
      chiefGuestEmail: chiefGuestEmail || '',
      chiefGuestPhone: chiefGuestPhone || '',
      chiefGuestBio: chiefGuestBio || '',
      chiefGuestLinkedin: chiefGuestLinkedin || '',
      prerequisites: prerequisites || '',
      registrationDeadline: registrationDeadline || null,
      eventDate: parsedEventDate,
      endDate: parsedEndDate,
      isMultiDay: computedIsMultiDay,
      durationDays: computedDurationDays,
      scheduleType: scheduleType || (computedIsMultiDay ? 'Multi-Day' : 'Single Day'),
      dailyTimingNote: dailyTimingNote || '',
      startTime: startTime || '10:00 AM',
      endTime: endTime || '01:00 PM',
      venue,
      departments: departments && departments.length ? departments : ['CSE', 'IT', 'AIDS', 'AIML', 'ECE', 'EEE', 'ME', 'CE'],
      eligibleBatches: eligibleBatches && eligibleBatches.length ? eligibleBatches : [getCurrentFinalYearBatch()],
      eventType: eventType || 'Training',
      status: initialStatus,
      description: description || '',
      maxParticipants: maxParticipants ? Number(maxParticipants) : 200,
    });

    // Automatically assign students from the selected departments & batches (sorted department & roll number wise)
    const eligibleStudents = await Student.find({
      department: { $in: newEvent.departments },
      batch: { $in: newEvent.eligibleBatches },
    }).sort({ department: 1, rollNumber: 1 });

    newEvent.attendance = eligibleStudents.map((s) => ({
      studentId: s._id,
      studentName: s.name,
      rollNumber: s.rollNumber,
      department: s.department,
      batch: s.batch,
      status: 'Registered',
      markedAt: null,
    }));

    await newEvent.save();

    res.status(201).json({
      success: true,
      message: 'Event created successfully',
      data: newEvent,
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Update placement event
// @route   PUT /api/events/:id
// @access  Private (Admin)
const updateEvent = async (req, res, next) => {
  try {
    const event = await PlacementEvent.findById(req.params.id);
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' });
    }

    const {
      title,
      chiefGuest,
      chiefGuestDesignation,
      chiefGuestCompany,
      chiefGuestEmail,
      chiefGuestPhone,
      chiefGuestBio,
      chiefGuestLinkedin,
      prerequisites,
      registrationDeadline,
      eventDate,
      endDate,
      isMultiDay,
      durationDays,
      scheduleType,
      dailyTimingNote,
      startTime,
      endTime,
      venue,
      departments,
      eligibleBatches,
      eventType,
      status,
      description,
      maxParticipants,
    } = req.body;

    if (title !== undefined) event.title = title;
    if (chiefGuest !== undefined) event.chiefGuest = chiefGuest;
    if (chiefGuestDesignation !== undefined) event.chiefGuestDesignation = chiefGuestDesignation;
    if (chiefGuestCompany !== undefined) event.chiefGuestCompany = chiefGuestCompany;
    if (chiefGuestEmail !== undefined) event.chiefGuestEmail = chiefGuestEmail;
    if (chiefGuestPhone !== undefined) event.chiefGuestPhone = chiefGuestPhone;
    if (chiefGuestBio !== undefined) event.chiefGuestBio = chiefGuestBio;
    if (chiefGuestLinkedin !== undefined) event.chiefGuestLinkedin = chiefGuestLinkedin;
    if (prerequisites !== undefined) event.prerequisites = prerequisites;
    if (registrationDeadline !== undefined) event.registrationDeadline = registrationDeadline;
    if (eventDate !== undefined) event.eventDate = eventDate;
    if (endDate !== undefined) event.endDate = endDate || null;
    if (isMultiDay !== undefined) {
      event.isMultiDay = isMultiDay;
    } else if (endDate !== undefined) {
      event.isMultiDay = Boolean(endDate && new Date(endDate) > new Date(event.eventDate));
    }
    if (durationDays !== undefined) {
      event.durationDays = Number(durationDays);
    } else if (event.endDate && event.eventDate) {
      event.durationDays = Math.max(1, Math.round((new Date(event.endDate) - new Date(event.eventDate)) / (1000 * 60 * 60 * 24)) + 1);
    }
    if (scheduleType !== undefined) event.scheduleType = scheduleType;
    if (dailyTimingNote !== undefined) event.dailyTimingNote = dailyTimingNote;
    if (startTime !== undefined) event.startTime = startTime;
    if (endTime !== undefined) event.endTime = endTime;
    if (venue !== undefined) event.venue = venue;
    if (eventType !== undefined) event.eventType = eventType;
    if (status === 'Cancelled') {
      event.status = 'Cancelled';
    } else {
      event.status = computeEventStatus(event, new Date());
    }

    // If status is set to Upcoming, reset all attendance to Registered/None
    if (event.status === 'Upcoming' && event.attendance) {
      event.attendance.forEach((att) => {
        att.status = 'Registered';
        att.markedAt = null;
      });
    }
    if (description !== undefined) event.description = description;
    if (maxParticipants !== undefined) event.maxParticipants = Number(maxParticipants);

    // Sync department and batch assignments
    if (departments !== undefined || eligibleBatches !== undefined) {
      if (departments !== undefined) event.departments = departments;
      if (eligibleBatches !== undefined) event.eligibleBatches = eligibleBatches;

      const eligibleStudents = await Student.find({
        department: { $in: event.departments },
        batch: { $in: event.eligibleBatches },
      }).sort({ department: 1, rollNumber: 1 });

      const existingRolls = new Set((event.attendance || []).map((a) => (a.rollNumber ? a.rollNumber.toUpperCase() : '')));
      for (const s of eligibleStudents) {
        if (!existingRolls.has(s.rollNumber.toUpperCase())) {
          event.attendance.push({
            studentId: s._id,
            studentName: s.name,
            rollNumber: s.rollNumber.toUpperCase(),
            department: s.department.toUpperCase(),
            batch: s.batch,
            status: 'Registered',
            markedAt: null,
          });
          existingRolls.add(s.rollNumber.toUpperCase());
        }
      }
    }

    await event.save();

    res.json({
      success: true,
      message: 'Event updated successfully',
      data: event,
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Delete placement event
// @route   DELETE /api/events/:id
// @access  Private (Admin)
const deleteEvent = async (req, res, next) => {
  try {
    const event = await PlacementEvent.findByIdAndDelete(req.params.id);
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' });
    }

    res.json({
      success: true,
      message: 'Event deleted successfully',
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Add single student to event attendance roster
// @route   POST /api/events/:id/attendance
// @access  Private (Admin)
const addStudentToAttendance = async (req, res, next) => {
  try {
    const { studentId, studentName, rollNumber, department, batch, status } = req.body;

    const event = await PlacementEvent.findById(req.params.id);
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' });
    }

    // Check if student already in attendance list
    const alreadyExists = event.attendance.some(
      (a) => a.rollNumber.toUpperCase() === rollNumber.toUpperCase()
    );

    if (alreadyExists) {
      return res.status(400).json({
        success: false,
        message: `Student with roll number ${rollNumber} is already registered for this event`,
      });
    }

    event.attendance.push({
      studentId: studentId || null,
      studentName,
      rollNumber: rollNumber.toUpperCase(),
      department: department.toUpperCase(),
      batch: batch || '2022-2026',
      status: status || 'Present',
      markedAt: status === 'Present' ? new Date() : null,
    });

    await event.save();

    res.json({
      success: true,
      message: 'Student added to attendance roster',
      data: event,
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Update single student attendance status (Present / Absent / Registered)
// @route   PATCH /api/events/:id/attendance/:recordId
// @access  Private (Admin)
const updateAttendanceStatus = async (req, res, next) => {
  try {
    const { status, remarks, date } = req.body;
    const { id, recordId } = req.params;

    const event = await PlacementEvent.findById(id);
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' });
    }

    // Auto-update event status according to event date/time before checking attendance permission
    const now = new Date();
    const calculatedStatus = computeEventStatus(event, now);
    if (calculatedStatus !== event.status) {
      event.status = calculatedStatus;
      await PlacementEvent.updateOne({ _id: event._id }, { $set: { status: calculatedStatus } });
    }

    // Only Ongoing and Completed events can have attendance edited
    if (event.status === 'Upcoming') {
      return res.status(400).json({
        success: false,
        message: 'Cannot record attendance for an upcoming event. Attendance marking opens only when the event is Ongoing or Completed.',
      });
    }

    const record = event.attendance.id(recordId);
    if (!record) {
      return res.status(404).json({ success: false, message: 'Attendance record not found' });
    }

    if (date) {
      // Attendance can only be recorded on the day of the session or after
      const todayStr = now.toISOString().split('T')[0];
      if (date > todayStr) {
        return res.status(400).json({
          success: false,
          message: `Cannot record attendance for a future date (${date}). Attendance can only be entered on or after the scheduled session date.`,
        });
      }

      // Date-wise attendance entry
      if (!record.dailyAttendance) record.dailyAttendance = [];
      const existingIdx = record.dailyAttendance.findIndex((d) => d.date === date);
      if (existingIdx >= 0) {
        if (status) {
          record.dailyAttendance[existingIdx].status = status;
          record.dailyAttendance[existingIdx].markedAt = status === 'Present' ? now : record.dailyAttendance[existingIdx].markedAt;
        }
        if (remarks !== undefined) record.dailyAttendance[existingIdx].remarks = remarks;
      } else {
        record.dailyAttendance.push({
          date,
          status: status || 'Present',
          markedAt: status === 'Present' ? now : null,
          remarks: remarks || '',
        });
      }

      // Update student's overall record status based on conducted days
      const leaveSet = new Set(event.leaveDates || []);
      const conductedDays = record.dailyAttendance.filter((d) => !leaveSet.has(d.date));
      const presentCount = conductedDays.filter((d) => d.status === 'Present').length;
      if (presentCount > 0) {
        record.status = 'Present';
        record.markedAt = now;
      } else if (conductedDays.some((d) => d.status === 'Absent')) {
        record.status = 'Absent';
      }
    } else {
      if (status) {
        record.status = status;
        record.markedAt = status === 'Present' ? now : record.markedAt;
      }
      if (remarks !== undefined) {
        record.remarks = remarks;
      }
    }

    await event.save();

    res.json({
      success: true,
      message: 'Attendance status updated',
      data: event,
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Bulk update attendance (Mark All Present, Mark All Absent, or Array)
// @route   POST /api/events/:id/attendance/bulk
// @access  Private (Admin)
const bulkUpdateAttendance = async (req, res, next) => {
  try {
    const { action, status, department, date } = req.body; // action: 'mark_all', status: 'Present'|'Absent'
    const event = await PlacementEvent.findById(req.params.id);
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' });
    }

    // Auto-update event status according to event date/time before checking attendance permission
    const now = new Date();
    const calculatedStatus = computeEventStatus(event, now);
    if (calculatedStatus !== event.status) {
      event.status = calculatedStatus;
      await PlacementEvent.updateOne({ _id: event._id }, { $set: { status: calculatedStatus } });
    }

    // Only Ongoing and Completed events can have attendance edited
    if (event.status === 'Upcoming') {
      return res.status(400).json({
        success: false,
        message: 'Cannot record attendance for an upcoming event. Attendance marking opens only when the event is Ongoing or Completed.',
      });
    }

    if (date) {
      const todayStr = now.toISOString().split('T')[0];
      if (date > todayStr) {
        return res.status(400).json({
          success: false,
          message: `Cannot record attendance for a future date (${date}). Attendance can only be entered on or after the scheduled session date.`,
        });
      }
    }

    const targetStatus = status || 'Present';
    const leaveSet = new Set(event.leaveDates || []);

    event.attendance.forEach((rec) => {
      if (!department || department === 'ALL' || rec.department === department) {
        if (date) {
          if (!rec.dailyAttendance) rec.dailyAttendance = [];
          const existingIdx = rec.dailyAttendance.findIndex((d) => d.date === date);
          if (existingIdx >= 0) {
            rec.dailyAttendance[existingIdx].status = targetStatus;
            if (targetStatus === 'Present') rec.dailyAttendance[existingIdx].markedAt = now;
          } else {
            rec.dailyAttendance.push({
              date,
              status: targetStatus,
              markedAt: targetStatus === 'Present' ? now : null,
              remarks: '',
            });
          }

          const conductedDays = rec.dailyAttendance.filter((d) => !leaveSet.has(d.date));
          const presentCount = conductedDays.filter((d) => d.status === 'Present').length;
          if (presentCount > 0) {
            rec.status = 'Present';
            rec.markedAt = now;
          } else if (targetStatus === 'Absent') {
            rec.status = 'Absent';
          }
        } else {
          rec.status = targetStatus;
          if (targetStatus === 'Present') rec.markedAt = now;
        }
      }
    });

    await event.save();

    res.json({
      success: true,
      message: `Updated attendance to ${targetStatus} for ${department ? department : 'all'} students${date ? ` on ${date}` : ''}`,
      data: event,
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Toggle or update leave / non-conducted dates for multi-day training
// @route   PATCH /api/events/:id/leave-dates
// @access  Private (Admin)
const updateLeaveDates = async (req, res, next) => {
  try {
    const { date, isLeave, leaveDates } = req.body;
    const event = await PlacementEvent.findById(req.params.id);
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' });
    }

    if (Array.isArray(leaveDates)) {
      event.leaveDates = leaveDates;
    } else if (date) {
      const set = new Set(event.leaveDates || []);
      if (isLeave) {
        set.add(date);
      } else {
        set.delete(date);
      }
      event.leaveDates = Array.from(set);
    }

    await event.save();

    res.json({
      success: true,
      message: 'Leave dates updated successfully',
      data: event,
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Auto-register students by department and batch
// @route   POST /api/events/:id/auto-register
// @access  Private (Admin)
const autoRegisterStudents = async (req, res, next) => {
  try {
    const { department, batch, count } = req.body;
    const event = await PlacementEvent.findById(req.params.id);
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' });
    }

    const filter = {};
    if (department && department !== 'ALL') {
      filter.department = department;
    } else {
      filter.department = { $in: event.departments };
    }

    if (batch && batch !== 'ALL') {
      filter.batch = batch;
    } else if (event.eligibleBatches && event.eligibleBatches.length) {
      filter.batch = { $in: event.eligibleBatches };
    }

    const students = await Student.find(filter)
      .sort({ department: 1, rollNumber: 1 })
      .limit(Number(count) || 100);

    const existingRolls = new Set(event.attendance.map((a) => a.rollNumber.toUpperCase()));
    let addedCount = 0;

    for (const s of students) {
      if (!existingRolls.has(s.rollNumber.toUpperCase())) {
        event.attendance.push({
          studentId: s._id,
          studentName: s.name,
          rollNumber: s.rollNumber.toUpperCase(),
          department: s.department.toUpperCase(),
          batch: s.batch,
          status: 'Registered',
          markedAt: null,
        });
        existingRolls.add(s.rollNumber.toUpperCase());
        addedCount++;
      }
    }

    await event.save();

    res.json({
      success: true,
      message: `Successfully registered ${addedCount} students for the event`,
      addedCount,
      data: event,
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Remove student from event attendance roster
// @route   DELETE /api/events/:id/attendance/:recordId
// @access  Private (Admin)
const removeStudentFromAttendance = async (req, res, next) => {
  try {
    const { id, recordId } = req.params;
    const event = await PlacementEvent.findById(id);
    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' });
    }

    event.attendance.pull({ _id: recordId });
    await event.save();

    res.json({
      success: true,
      message: 'Student removed from attendance roster',
      data: event,
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Register current student for an event/training (Disabled - Assigned by Admin)
// @route   POST /api/events/:id/register
// @access  Private (Student)
const registerForEvent = async (req, res, next) => {
  return res.status(403).json({
    success: false,
    message: 'Student self-registration is disabled. Students are officially assigned to training programs by Admin based on department and batch.',
  });
};

// @desc    Unregister current student from an event/training (Disabled)
// @route   DELETE /api/events/:id/register
// @access  Private (Student)
const unregisterFromEvent = async (req, res, next) => {
  return res.status(403).json({
    success: false,
    message: 'Students cannot unregister from mandatory training programs assigned to their department by the Placement Cell.',
  });
};

module.exports = {
  getEvents,
  getEventById,
  createEvent,
  updateEvent,
  deleteEvent,
  addStudentToAttendance,
  updateAttendanceStatus,
  bulkUpdateAttendance,
  autoRegisterStudents,
  removeStudentFromAttendance,
  updateLeaveDates,
  registerForEvent,
  unregisterFromEvent,
};
