import { useState, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  HiOutlineCalendar,
  HiOutlinePlus,
  HiOutlineUserGroup,
  HiOutlineLocationMarker,
  HiOutlineClock,
  HiOutlinePencilAlt,
  HiOutlineTrash,
  HiOutlineSearch,
  HiOutlineFilter,
  HiOutlineCheck,
  HiOutlineX,
  HiOutlineDownload,
  HiOutlineDocumentText,
  HiOutlineRefresh,
  HiOutlineSparkles,
  HiOutlineOfficeBuilding,
  HiOutlineUserAdd,
  HiOutlineAcademicCap,
  HiOutlineEye,
  HiOutlineMail,
  HiOutlinePhone,
  HiOutlineExternalLink,
  HiOutlineInformationCircle,
} from 'react-icons/hi';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import 'jspdf-autotable';
import Loader from '../components/common/Loader';
import ConfirmModal from '../components/common/ConfirmModal';
import {
  getEvents,
  createEvent,
  updateEvent,
  deleteEvent,
  addStudentToAttendance,
  updateAttendanceStatus,
  bulkUpdateAttendance,
  autoRegisterStudents,
  removeStudentFromAttendance,
  updateLeaveDates,
} from '../api/eventApi';
import { getBatches } from '../api/studentApi';
import {
  getCurrentFinalYearBatch,
  filterAvailableBatches,
  getBatchLabel,
} from '../utils/batchUtils';
import { computeEventStatus } from '../utils/eventUtils';
import '../styles/events.css';

const ALL_DEPARTMENTS = ['CSE', 'IT', 'AIDS', 'AIML', 'ECE', 'EEE', 'ME', 'CE'];

const TRAINING_TYPES = [
  'Technical Training',
  'Aptitude Training',
  'Soft Skills Training',
  'Bootcamp',
  'Mock Interview Drive',
  'Training',
  'Other',
];

const EVENT_TYPES = [
  'Workshop',
  'Tech Talk',
  'Guest Lecture',
  'Seminar',
  'Hackathon',
  'Webinar',
  'Orientation',
  'Other',
];

const ALL_EVENT_TYPES = [...EVENT_TYPES, ...TRAINING_TYPES];

const isTrainingType = (type) =>
  TRAINING_TYPES.filter((t) => t !== 'Other').includes(type) ||
  type?.toLowerCase().includes('training') ||
  type === 'Bootcamp';

// Extract all calendar dates for an event / training
const getEventDatesList = (evt) => {
  if (!evt || !evt.eventDate) return [];
  const start = new Date(evt.eventDate);
  if (isNaN(start.getTime())) return [];

  const startStr = typeof evt.eventDate === 'string' && evt.eventDate.includes('T')
    ? evt.eventDate.split('T')[0]
    : new Date(evt.eventDate).toISOString().split('T')[0];

  if (!evt.isMultiDay || !evt.endDate) {
    return [startStr];
  }

  const endStr = typeof evt.endDate === 'string' && evt.endDate.includes('T')
    ? evt.endDate.split('T')[0]
    : new Date(evt.endDate).toISOString().split('T')[0];
  const end = new Date(endStr);
  if (isNaN(end.getTime()) || end < start) {
    return [startStr];
  }

  const dates = [];
  const curr = new Date(startStr);
  curr.setHours(0, 0, 0, 0);
  const endMidnight = new Date(endStr);
  endMidnight.setHours(0, 0, 0, 0);

  let count = 0;
  while (curr <= endMidnight && count < 90) {
    const y = curr.getFullYear();
    const m = String(curr.getMonth() + 1).padStart(2, '0');
    const d = String(curr.getDate()).padStart(2, '0');
    dates.push(`${y}-${m}-${d}`);
    curr.setDate(curr.getDate() + 1);
    count++;
  }
  return dates.length > 0 ? dates : [startStr];
};

const formatDateBadge = (dateStr) => {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length < 3) return dateStr;
  const dt = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (isNaN(dt.getTime())) return dateStr;
  return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
};

const formatDayOfWeek = (dateStr) => {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length < 3) return '';
  const dt = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (isNaN(dt.getTime())) return '';
  return dt.toLocaleDateString('en-IN', { weekday: 'short' });
};

const getTodayDateStr = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const isDateInFuture = (dateStr) => {
  if (!dateStr) return false;
  return dateStr > getTodayDateStr();
};

const getStudentDayStatus = (rec, dateStr, evt) => {
  if (!rec) return 'Registered';

  // Future training dates haven't started yet! Attendance is only provided on the day or after.
  if (isDateInFuture(dateStr)) {
    return 'Registered';
  }

  if (rec.dailyAttendance && rec.dailyAttendance.length > 0) {
    const item = rec.dailyAttendance.find((d) => d.date === dateStr);
    if (item && item.status) return item.status;
  }
  if (evt?.status === 'Upcoming') return 'Registered';

  const startStr = typeof evt?.eventDate === 'string' && evt.eventDate.includes('T')
    ? evt.eventDate.split('T')[0]
    : evt?.eventDate;

  if (startStr && dateStr === startStr) {
    return rec.status || 'Registered';
  }
  return rec.status || 'Registered';
};

const getStudentConductedSummary = (rec, allDates, leaveDates, evt) => {
  const leaveSet = new Set(leaveDates || []);
  const todayStr = getTodayDateStr();

  // Only sessions that occurred on or before today and not on a leave day are conducted so far!
  const conductedSoFar = allDates.filter((d) => !leaveSet.has(d) && d <= todayStr);
  if (conductedSoFar.length === 0) return { attended: 0, total: 0, pct: 0 };

  let attended = 0;
  conductedSoFar.forEach((d) => {
    const st = getStudentDayStatus(rec, d, evt);
    if (st === 'Present') attended++;
  });

  const pct = Math.round((attended / conductedSoFar.length) * 100);
  return { attended, total: conductedSoFar.length, pct };
};

const initialFormState = {
  title: '',
  chiefGuest: '',
  chiefGuestDesignation: '',
  chiefGuestCompany: '',
  chiefGuestEmail: '',
  chiefGuestPhone: '',
  chiefGuestBio: '',
  chiefGuestLinkedin: '',
  prerequisites: '',
  registrationDeadline: '',
  eventDate: '',
  isMultiDay: false,
  endDate: '',
  durationDays: 1,
  scheduleType: 'Single Day',
  dailyTimingNote: '',
  startTime: '10:00 AM',
  endTime: '01:00 PM',
  venue: '',
  departments: ['CSE', 'IT', 'AIDS', 'AIML', 'ECE', 'EEE', 'ME', 'CE'],
  eligibleBatches: [getCurrentFinalYearBatch()],
  eventType: 'Workshop',
  customEventType: '',
  status: 'Upcoming',
  description: '',
  maxParticipants: 150,
  autoRegisterEligible: true,
};

const EventsPage = () => {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);

  // Available enrolled batches from student database
  const [availableBatches, setAvailableBatches] = useState([]);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all'); // 'all' | 'Event' | 'Training'

  // Event Modal (Create / Edit)
  const [showEventModal, setShowEventModal] = useState(false);
  const [editingEventId, setEditingEventId] = useState(null);
  const [moduleCategory, setModuleCategory] = useState('Event'); // 'Event' | 'Training'
  const [form, setForm] = useState(initialFormState);
  const [savingEvent, setSavingEvent] = useState(false);

  // Attendance Roster Modal
  const [activeEvent, setActiveEvent] = useState(null);
  const [selectedAttendanceDate, setSelectedAttendanceDate] = useState('');
  const [attendanceViewMode, setAttendanceViewMode] = useState('day'); // 'day' | 'matrix'
  const [togglingLeave, setTogglingLeave] = useState(false);
  const [attendanceSearch, setAttendanceSearch] = useState('');
  const [attendanceDeptFilter, setAttendanceDeptFilter] = useState('ALL');
  const [attendanceStatusFilter, setAttendanceStatusFilter] = useState('all');

  // Manual Add Student to Attendance Form
  const [showAddStudentForm, setShowAddStudentForm] = useState(false);
  const [newStudent, setNewStudent] = useState({
    studentName: '',
    rollNumber: '',
    department: 'CSE',
    batch: getCurrentFinalYearBatch(),
    status: 'Present',
  });

  // Delete Confirm Modal
  const [deleteEventId, setDeleteEventId] = useState(null);

  // View Event & Resource Person Details Modal
  const [viewingEvent, setViewingEvent] = useState(null);

  // Lock body scroll when any modal is open
  useEffect(() => {
    if (showEventModal || activeEvent || viewingEvent) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [showEventModal, activeEvent, viewingEvent]);

  // Keep viewingEvent updated if events array refetches
  useEffect(() => {
    if (viewingEvent) {
      const refreshed = events.find((e) => e._id === viewingEvent._id);
      if (refreshed) setViewingEvent(refreshed);
    }
  }, [events]);

  // Fetch all events
  const fetchEvents = useCallback(async () => {
    try {
      setLoading(true);
      const res = await getEvents({
        search: search || undefined,
        status: statusFilter !== 'all' ? statusFilter : undefined,
        department: deptFilter !== 'ALL' ? deptFilter : undefined,
        eventType: typeFilter !== 'all' ? typeFilter : undefined,
      });
      setEvents(res.data || []);

      // If active event is open, update its state too
      if (activeEvent) {
        const updated = res.data?.find((e) => e._id === activeEvent._id);
        if (updated) setActiveEvent(updated);
      }
    } catch {
      toast.error('Failed to load placement events');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, deptFilter, typeFilter, activeEvent]);

  useEffect(() => {
    fetchEvents();
  }, [search, statusFilter, deptFilter, typeFilter]);

  // Load available batches dynamically from students database
  useEffect(() => {
    getBatches()
      .then((res) => {
        if (Array.isArray(res.data) && res.data.length > 0) {
          const active = filterAvailableBatches(res.data);
          setAvailableBatches(active.length > 0 ? active : [getCurrentFinalYearBatch()]);
        } else {
          setAvailableBatches([getCurrentFinalYearBatch()]);
        }
      })
      .catch(() => {
        setAvailableBatches([getCurrentFinalYearBatch()]);
      });
  }, []);

  const displayBatches = useMemo(() => {
    const current = getCurrentFinalYearBatch();
    if (availableBatches.length > 0) return availableBatches;
    return [current];
  }, [availableBatches]);

  // Handle Event / Training Category Selection
  const handleCategoryChange = (newCat) => {
    setModuleCategory(newCat);
    if (newCat === 'Training') {
      if (form.eventType !== 'Other' && !TRAINING_TYPES.includes(form.eventType)) {
        setForm((prev) => ({ ...prev, eventType: 'Technical Training', customEventType: '' }));
      }
    } else if (newCat === 'Event') {
      if (form.eventType !== 'Other' && !EVENT_TYPES.includes(form.eventType)) {
        setForm((prev) => ({ ...prev, eventType: 'Workshop', customEventType: '' }));
      }
    }
  };

  // Process events with dynamic date-based status
  const processedEvents = useMemo(() => {
    const now = new Date();
    return events.map((e) => {
      const dynamicStatus = computeEventStatus(e, now);
      if (dynamicStatus !== e.status) {
        return { ...e, status: dynamicStatus };
      }
      return e;
    });
  }, [events]);

  // Overall Statistics
  const stats = useMemo(() => {
    const total = processedEvents.length;
    const upcoming = processedEvents.filter((e) => e.status === 'Upcoming').length;
    const ongoing = processedEvents.filter((e) => e.status === 'Ongoing').length;
    const completed = processedEvents.filter((e) => e.status === 'Completed').length;
    const eventsCount = processedEvents.filter((e) => !isTrainingType(e.eventType)).length;
    const trainingsCount = processedEvents.filter((e) => isTrainingType(e.eventType)).length;

    let totalRegistered = 0;
    let totalPresent = 0;

    processedEvents.forEach((e) => {
      if (e.attendance) {
        totalRegistered += e.attendance.length;
        totalPresent += e.attendance.filter((a) => a.status === 'Present').length;
      }
    });

    const rate = totalRegistered > 0 ? Math.round((totalPresent / totalRegistered) * 100) : 0;

    return { total, upcoming, ongoing, completed, totalRegistered, totalPresent, rate, eventsCount, trainingsCount };
  }, [processedEvents]);

  // Dynamic custom event types that users entered via "Other"
  const customEventTypesInList = useMemo(() => {
    const known = new Set([...EVENT_TYPES, ...TRAINING_TYPES]);
    const set = new Set();
    processedEvents.forEach((e) => {
      if (e.eventType && !known.has(e.eventType) && e.eventType !== 'Other') {
        set.add(e.eventType);
      }
    });
    return Array.from(set);
  }, [processedEvents]);

  // Arrange events: Ongoing on top, Upcoming next (chronological date-wise), Completed down, Cancelled at bottom
  const sortedEvents = useMemo(() => {
    const STATUS_PRIORITY = {
      'Ongoing': 1,
      'Upcoming': 2,
      'Completed': 3,
      'Cancelled': 4,
    };

    let list = processedEvents;

    // Apply Event vs Training category toggle filter
    if (categoryFilter === 'Event') {
      list = list.filter((e) => !isTrainingType(e.eventType));
    } else if (categoryFilter === 'Training') {
      list = list.filter((e) => isTrainingType(e.eventType));
    }

    return [...list].sort((a, b) => {
      const pA = STATUS_PRIORITY[a.status] || 99;
      const pB = STATUS_PRIORITY[b.status] || 99;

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
  }, [processedEvents, categoryFilter]);

  // Handle Event Modal Open
  const handleOpenCreateModal = () => {
    setEditingEventId(null);
    const defaultBatch = displayBatches[0] || getCurrentFinalYearBatch();
    setForm({
      ...initialFormState,
      eligibleBatches: [defaultBatch],
      eventType: 'Workshop',
      customEventType: '',
    });
    setModuleCategory('Event');
    setShowEventModal(true);
  };

  const handleOpenEditModal = (evt) => {
    setEditingEventId(evt._id);
    const isTraining = isTrainingType(evt.eventType);
    setModuleCategory(isTraining ? 'Training' : 'Event');

    // Only allow available batches, or fallback to first available
    const currentBatch = getCurrentFinalYearBatch();
    let batches = (evt.eligibleBatches || []).filter((b) => displayBatches.includes(b));
    if (!batches.length) batches = [displayBatches[0] || currentBatch];

    const currentStatus = computeEventStatus(evt, new Date());

    const isKnownEvent = EVENT_TYPES.includes(evt.eventType) && evt.eventType !== 'Other';
    const isKnownTraining = TRAINING_TYPES.includes(evt.eventType) && evt.eventType !== 'Other';
    const isPredefined = isKnownEvent || isKnownTraining;

    setForm({
      title: evt.title || '',
      chiefGuest: evt.chiefGuest || '',
      chiefGuestDesignation: evt.chiefGuestDesignation || '',
      chiefGuestCompany: evt.chiefGuestCompany || '',
      chiefGuestEmail: evt.chiefGuestEmail || '',
      chiefGuestPhone: evt.chiefGuestPhone || '',
      chiefGuestBio: evt.chiefGuestBio || '',
      chiefGuestLinkedin: evt.chiefGuestLinkedin || '',
      prerequisites: evt.prerequisites || '',
      registrationDeadline: evt.registrationDeadline ? evt.registrationDeadline.split('T')[0] : '',
      eventDate: evt.eventDate ? evt.eventDate.split('T')[0] : '',
      isMultiDay: !!evt.isMultiDay,
      endDate: evt.endDate ? evt.endDate.split('T')[0] : '',
      durationDays: evt.durationDays || 1,
      scheduleType: evt.scheduleType || (evt.isMultiDay ? 'Multi-Day Training' : 'Single Day'),
      dailyTimingNote: evt.dailyTimingNote || '',
      startTime: evt.startTime || '10:00 AM',
      endTime: evt.endTime || '01:00 PM',
      venue: evt.venue || '',
      departments: evt.departments || ALL_DEPARTMENTS,
      eligibleBatches: batches,
      eventType: isPredefined ? evt.eventType : 'Other',
      customEventType: isPredefined ? '' : (evt.eventType || ''),
      status: evt.status === 'Cancelled' ? 'Cancelled' : currentStatus,
      description: evt.description || '',
      maxParticipants: evt.maxParticipants || 150,
      autoRegisterEligible: false,
    });
    setShowEventModal(true);
  };

  const handleDepartmentToggle = (dept) => {
    setForm((prev) => {
      const exists = prev.departments.includes(dept);
      if (exists) {
        if (prev.departments.length === 1) {
          toast.error('At least one department must be selected');
          return prev;
        }
        return { ...prev, departments: prev.departments.filter((d) => d !== dept) };
      } else {
        return { ...prev, departments: [...prev.departments, dept] };
      }
    });
  };

  const handleBatchToggle = (b) => {
    setForm((prev) => {
      const exists = prev.eligibleBatches.includes(b);
      if (exists) {
        if (prev.eligibleBatches.length === 1) return prev;
        return { ...prev, eligibleBatches: prev.eligibleBatches.filter((item) => item !== b) };
      } else {
        return { ...prev, eligibleBatches: [...prev.eligibleBatches, b] };
      }
    });
  };

  // Submit Create / Edit Event
  const handleSubmitEvent = async (e) => {
    e.preventDefault();
    if (!form.title.trim()) return toast.error('Event name is required');
    if (!form.chiefGuest.trim()) return toast.error('Chief guest name is required');
    if (!form.eventDate) return toast.error('Event date is required');
    if (form.isMultiDay) {
      if (!form.endDate) return toast.error('Please select an end date for multi-day training');
      if (form.endDate < form.eventDate) return toast.error('End date cannot be earlier than start date');
    }
    if (!form.venue.trim()) return toast.error('Venue is required');
    if (!form.departments.length) return toast.error('Select at least one department');

    const finalEventType = form.eventType === 'Other'
      ? (form.customEventType || '').trim()
      : form.eventType;

    if (form.eventType === 'Other' && !finalEventType) {
      return toast.error('Please specify the event category / name');
    }

    try {
      setSavingEvent(true);
      const submitData = {
        ...form,
        eventType: finalEventType,
      };

      if (editingEventId) {
        await updateEvent(editingEventId, submitData);
        toast.success('Event updated successfully');
      } else {
        await createEvent(submitData);
        toast.success('Upcoming event created successfully');
      }
      setShowEventModal(false);
      fetchEvents();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to save event');
    } finally {
      setSavingEvent(false);
    }
  };

  // Delete Event
  const handleConfirmDelete = async () => {
    if (!deleteEventId) return;
    try {
      await deleteEvent(deleteEventId);
      toast.success('Event deleted successfully');
      setDeleteEventId(null);
      if (activeEvent?._id === deleteEventId) setActiveEvent(null);
      fetchEvents();
    } catch {
      toast.error('Failed to delete event');
    }
  };

  // Open Attendance Modal
  const handleOpenAttendance = (evt) => {
    const now = new Date();
    const dynamicStatus = computeEventStatus(evt, now);
    const updatedEvt = dynamicStatus !== evt.status ? { ...evt, status: dynamicStatus } : evt;
    setActiveEvent(updatedEvt);

    const dates = getEventDatesList(updatedEvt);
    const todayStr = now.toISOString().split('T')[0];
    const initialDate = dates.includes(todayStr) ? todayStr : (dates[0] || '');
    setSelectedAttendanceDate(initialDate);
    setAttendanceViewMode('day');

    setAttendanceSearch('');
    setAttendanceDeptFilter('ALL');
    setAttendanceStatusFilter('all');
    setShowAddStudentForm(false);
  };

  // Toggle Single Student Attendance Status
  const handleToggleStudentStatus = async (recordId, currentDayStatus) => {
    if (!activeEvent) return;
    if (isDateInFuture(selectedAttendanceDate)) {
      return toast.error('Attendance can only be recorded on or after the scheduled session date');
    }
    const nextStatus = currentDayStatus === 'Present' ? 'Absent' : 'Present';
    try {
      const res = await updateAttendanceStatus(activeEvent._id, recordId, {
        status: nextStatus,
        date: selectedAttendanceDate,
      });
      toast.success(`Marked as ${nextStatus} (${formatDateBadge(selectedAttendanceDate)})`);
      setActiveEvent(res.data);
      setEvents((prev) => prev.map((ev) => (ev._id === res.data._id ? res.data : ev)));
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update attendance status');
    }
  };

  // Bulk Update Attendance
  const handleBulkAttendance = async (status) => {
    if (!activeEvent) return;
    if (isDateInFuture(selectedAttendanceDate)) {
      return toast.error('Attendance can only be recorded on or after the scheduled session date');
    }
    try {
      const res = await bulkUpdateAttendance(activeEvent._id, {
        status,
        department: attendanceDeptFilter !== 'ALL' ? attendanceDeptFilter : undefined,
        date: selectedAttendanceDate,
      });
      toast.success(
        `Marked ${status} for ${attendanceDeptFilter !== 'ALL' ? attendanceDeptFilter : 'all'} students (${formatDateBadge(selectedAttendanceDate)})`
      );
      setActiveEvent(res.data);
      setEvents((prev) => prev.map((ev) => (ev._id === res.data._id ? res.data : ev)));
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update attendance in bulk');
    }
  };

  // Toggle Leave Day / Conducted Day
  const handleToggleLeaveDay = async (targetDate) => {
    if (!activeEvent) return;
    const dToToggle = targetDate || selectedAttendanceDate;
    const isCurrentlyLeave = (activeEvent.leaveDates || []).includes(dToToggle);
    const nextIsLeave = !isCurrentlyLeave;
    try {
      setTogglingLeave(true);
      const res = await updateLeaveDates(activeEvent._id, {
        date: dToToggle,
        isLeave: nextIsLeave,
      });
      toast.success(
        nextIsLeave
          ? `Marked ${formatDateBadge(dToToggle)} as Leave Day (No Training Conducted)`
          : `Marked ${formatDateBadge(dToToggle)} as Conducted Session`
      );
      setActiveEvent(res.data);
      setEvents((prev) => prev.map((ev) => (ev._id === res.data._id ? res.data : ev)));
    } catch {
      toast.error('Failed to update leave day setting');
    } finally {
      setTogglingLeave(false);
    }
  };

  // Auto-Register Students
  const handleAutoRegister = async () => {
    if (!activeEvent) return;
    try {
      const res = await autoRegisterStudents(activeEvent._id, {
        department: attendanceDeptFilter !== 'ALL' ? attendanceDeptFilter : undefined,
        count: 50,
      });
      toast.success(res.message || 'Students auto-registered');
      setActiveEvent(res.data);
      setEvents((prev) => prev.map((ev) => (ev._id === res.data._id ? res.data : ev)));
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to auto-register students');
    }
  };

  // Add Manual Student to Attendance
  const handleAddStudentSubmit = async (e) => {
    e.preventDefault();
    if (!newStudent.studentName.trim() || !newStudent.rollNumber.trim()) {
      return toast.error('Name and Roll Number are required');
    }
    try {
      const res = await addStudentToAttendance(activeEvent._id, newStudent);
      toast.success('Student added to roster');
      setActiveEvent(res.data);
      setEvents((prev) => prev.map((ev) => (ev._id === res.data._id ? res.data : ev)));
      setNewStudent({
        studentName: '',
        rollNumber: '',
        department: 'CSE',
        batch: getCurrentFinalYearBatch(),
        status: 'Present',
      });
      setShowAddStudentForm(false);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to add student');
    }
  };

  // Remove Student from Attendance
  const handleRemoveStudent = async (recordId) => {
    if (!window.confirm('Remove this student from the attendance roster?')) return;
    try {
      const res = await removeStudentFromAttendance(activeEvent._id, recordId);
      toast.success('Student removed');
      setActiveEvent(res.data);
      setEvents((prev) => prev.map((ev) => (ev._id === res.data._id ? res.data : ev)));
    } catch {
      toast.error('Failed to remove student');
    }
  };

  // Date and Session computations for Active Event
  const activeDates = useMemo(() => getEventDatesList(activeEvent), [activeEvent]);
  const activeLeaveDates = useMemo(() => activeEvent?.leaveDates || [], [activeEvent]);
  const activeConductedDates = useMemo(
    () => activeDates.filter((d) => !activeLeaveDates.includes(d)),
    [activeDates, activeLeaveDates]
  );
  const activeConductedSoFar = useMemo(() => {
    const todayStr = getTodayDateStr();
    return activeConductedDates.filter((d) => d <= todayStr);
  }, [activeConductedDates]);

  const isCurrentDateLeave = activeLeaveDates.includes(selectedAttendanceDate);
  const isCurrentDateFuture = isDateInFuture(selectedAttendanceDate);
  const currentDayIndex = activeDates.indexOf(selectedAttendanceDate);

  const dayStats = useMemo(() => {
    if (!activeEvent?.attendance) return { present: 0, absent: 0, total: 0, rate: 0 };
    const total = activeEvent.attendance.length;
    if (isDateInFuture(selectedAttendanceDate)) {
      return { present: 0, absent: 0, total, rate: 0 };
    }
    let present = 0;
    let absent = 0;
    activeEvent.attendance.forEach((rec) => {
      const st = getStudentDayStatus(rec, selectedAttendanceDate, activeEvent);
      if (st === 'Present') present++;
      else if (st === 'Absent') absent++;
    });
    const rate = total > 0 ? Math.round((present / total) * 100) : 0;
    return { present, absent, total, rate };
  }, [activeEvent, selectedAttendanceDate]);

  // Filtered & Sorted Roster for Active Event (Department-wise, then Register Number-wise)
  const filteredRoster = useMemo(() => {
    if (!activeEvent || !activeEvent.attendance) return [];
    const list = activeEvent.attendance.filter((rec) => {
      const matchSearch =
        rec.studentName.toLowerCase().includes(attendanceSearch.toLowerCase()) ||
        rec.rollNumber.toLowerCase().includes(attendanceSearch.toLowerCase());
      const matchDept = attendanceDeptFilter === 'ALL' || rec.department === attendanceDeptFilter;

      const dayStatus = getStudentDayStatus(rec, selectedAttendanceDate, activeEvent);
      const matchStatus = attendanceStatusFilter === 'all' || dayStatus === attendanceStatusFilter;
      return matchSearch && matchDept && matchStatus;
    });

    return list.sort((a, b) => {
      const deptA = (a.department || '').trim().toUpperCase();
      const deptB = (b.department || '').trim().toUpperCase();

      const idxA = ALL_DEPARTMENTS.indexOf(deptA);
      const idxB = ALL_DEPARTMENTS.indexOf(deptB);

      let deptCompare = 0;
      if (idxA !== -1 && idxB !== -1) {
        deptCompare = idxA - idxB;
      } else if (idxA !== -1) {
        deptCompare = -1;
      } else if (idxB !== -1) {
        deptCompare = 1;
      } else {
        deptCompare = deptA.localeCompare(deptB);
      }

      if (deptCompare !== 0) return deptCompare;

      const rollA = (a.rollNumber || '').trim().toUpperCase();
      const rollB = (b.rollNumber || '').trim().toUpperCase();
      return rollA.localeCompare(rollB, undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [activeEvent, attendanceSearch, attendanceDeptFilter, attendanceStatusFilter, selectedAttendanceDate]);

  // Export Attendance to Excel
  const handleExportExcel = () => {
    if (!activeEvent || !activeEvent.attendance) return;

    if (activeEvent.isMultiDay && activeDates.length > 1) {
      const dataToExport = filteredRoster.map((rec, index) => {
        const row = {
          'S.No': index + 1,
          'Roll Number': rec.rollNumber,
          'Student Name': rec.studentName,
          Department: rec.department,
          Batch: rec.batch,
        };

        activeDates.forEach((dStr, idx) => {
          const isLeave = activeLeaveDates.includes(dStr);
          const isFuture = isDateInFuture(dStr);
          const colHeader = `Day ${idx + 1} (${formatDateBadge(dStr)})`;
          if (isLeave) {
            row[colHeader] = 'LEAVE (NO TRAINING)';
          } else if (isFuture) {
            row[colHeader] = 'UPCOMING (NOT STARTED)';
          } else {
            const st = getStudentDayStatus(rec, dStr, activeEvent);
            row[colHeader] = st === 'Present' ? 'PRESENT' : st === 'Absent' ? 'ABSENT' : 'NOT MARKED';
          }
        });

        const summ = getStudentConductedSummary(rec, activeDates, activeLeaveDates, activeEvent);
        row['Conducted Days Attended'] = summ.attended;
        row['Conducted Days So Far'] = summ.total;
        row['Attendance % (So Far)'] = `${summ.pct}%`;
        row['Remarks'] = rec.remarks || '';
        return row;
      });

      const worksheet = XLSX.utils.json_to_sheet(dataToExport);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Training Attendance');
      const filename = `${activeEvent.title.replace(/[^a-zA-Z0-9]/g, '_')}_Datewise_Attendance.xlsx`;
      XLSX.writeFile(workbook, filename);
      toast.success('Complete date-wise training attendance exported to Excel');
    } else {
      const dataToExport = filteredRoster.map((rec, index) => ({
        'S.No': index + 1,
        'Roll Number': rec.rollNumber,
        'Student Name': rec.studentName,
        Department: rec.department,
        Batch: rec.batch,
        'Attendance Status': rec.status,
        'Marked Time': rec.markedAt ? new Date(rec.markedAt).toLocaleString('en-IN') : 'N/A',
        Remarks: rec.remarks || '',
      }));

      const worksheet = XLSX.utils.json_to_sheet(dataToExport);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Attendance');
      const filename = `${activeEvent.title.replace(/[^a-zA-Z0-9]/g, '_')}_Attendance.xlsx`;
      XLSX.writeFile(workbook, filename);
      toast.success('Attendance exported to Excel');
    }
  };

  // Export Attendance to PDF
  const handleExportPDF = () => {
    if (!activeEvent || !activeEvent.attendance) return;
    const doc = new jsPDF();

    // Header Title
    doc.setFontSize(16);
    doc.setTextColor(11, 29, 55);
    doc.text('NADAR SARASWATHI COLLEGE OF ENGINEERING & TECHNOLOGY', 14, 15);
    doc.setFontSize(12);
    doc.setTextColor(197, 158, 81);
    doc.text(`Event Attendance: ${activeEvent.title}`, 14, 23);

    // Event Details Subhead
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    const dateStr = activeEvent.isMultiDay && activeEvent.endDate
      ? `${new Date(activeEvent.eventDate).toLocaleDateString('en-IN')} - ${new Date(activeEvent.endDate).toLocaleDateString('en-IN')} (${activeEvent.durationDays || 'Multi'} Days)`
      : activeEvent.eventDate ? new Date(activeEvent.eventDate).toLocaleDateString('en-IN') : '';
    doc.text(`Chief Guest: ${activeEvent.chiefGuest} | Venue: ${activeEvent.venue} | Date: ${dateStr}`, 14, 29);

    if (activeEvent.isMultiDay && activeDates.length > 1) {
      doc.text(
        `Selected Day: ${formatDateBadge(selectedAttendanceDate)} (${isCurrentDateLeave ? 'Leave Day' : 'Conducted Session'}) | Conducted: ${activeConductedDates.length}/${activeDates.length} Days | Leave: ${activeLeaveDates.length} Days`,
        14,
        35
      );
    } else {
      doc.text(
        `Total Registered: ${activeEvent.attendance.length} | Present: ${
          activeEvent.attendance.filter((a) => a.status === 'Present').length
        } | Attendance Rate: ${activeEvent.attendancePercentage || 0}%`,
        14,
        35
      );
    }

    const tableRows = filteredRoster.map((rec, idx) => {
      if (activeEvent.isMultiDay && activeDates.length > 1) {
        const daySt = isCurrentDateLeave ? 'Leave Day' : getStudentDayStatus(rec, selectedAttendanceDate, activeEvent);
        const summ = getStudentConductedSummary(rec, activeDates, activeLeaveDates, activeEvent);
        return [
          idx + 1,
          rec.rollNumber,
          rec.studentName,
          rec.department,
          rec.batch,
          daySt,
          `${summ.attended}/${summ.total} (${summ.pct}%)`,
        ];
      }
      return [
        idx + 1,
        rec.rollNumber,
        rec.studentName,
        rec.department,
        rec.batch,
        rec.status,
      ];
    });

    const headers = activeEvent.isMultiDay && activeDates.length > 1
      ? [['#', 'Roll Number', 'Student Name', 'Dept', 'Batch', `Day (${formatDateBadge(selectedAttendanceDate)})`, 'Overall (Conducted)']]
      : [['#', 'Roll Number', 'Student Name', 'Dept', 'Batch', 'Attendance']];

    doc.autoTable({
      startY: 40,
      head: headers,
      body: tableRows,
      theme: 'grid',
      headStyles: { fillColor: [11, 29, 55], textColor: 255 },
      styles: { fontSize: 8 },
    });

    const filename = `${activeEvent.title.replace(/[^a-zA-Z0-9]/g, '_')}_Attendance.pdf`;
    doc.save(filename);
    toast.success('Attendance exported to PDF');
  };

  // Color helper for Event Type
  const getTypePillStyle = (type) => {
    switch (type) {
      case 'Training':
      case 'Technical Training':
        return { background: '#f0fdf4', color: '#16a34a', border: '1px solid #bbf7d0' };
      case 'Aptitude Training':
        return { background: '#fefce8', color: '#ca8a04', border: '1px solid #fef08a' };
      case 'Soft Skills Training':
        return { background: '#faf5ff', color: '#a855f7', border: '1px solid #e9d5ff' };
      case 'Workshop':
        return { background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe' };
      case 'Tech Talk':
        return { background: '#e0e7ff', color: '#4338ca', border: '1px solid #c7d2fe' };
      case 'Guest Lecture':
        return { background: '#fdf4ff', color: '#9333ea', border: '1px solid #f0abfc' };
      case 'Bootcamp':
        return { background: '#ecfdf5', color: '#059669', border: '1px solid #a7f3d0' };
      case 'Seminar':
        return { background: '#fef3c7', color: '#b45309', border: '1px solid #fde68a' };
      case 'Mock Interview Drive':
        return { background: '#fff1f2', color: '#e11d48', border: '1px solid #fecdd3' };
      case 'Hackathon':
        return { background: '#f5f3ff', color: '#6d28d9', border: '1px solid #ddd6fe' };
      case 'Webinar':
        return { background: '#f0f9ff', color: '#0284c7', border: '1px solid #bae6fd' };
      case 'Orientation':
        return { background: '#fff7ed', color: '#c2410c', border: '1px solid #ffedd5' };
      default:
        return { background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0' };
    }
  };

  const getStatusBadgeStyle = (st) => {
    switch (st) {
      case 'Upcoming':
        return { background: '#fef3c7', color: '#b45309', border: '1px solid #fde68a' };
      case 'Ongoing':
        return { background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe' };
      case 'Completed':
        return { background: '#ecfdf5', color: '#059669', border: '1px solid #a7f3d0' };
      case 'Cancelled':
        return { background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca' };
      default:
        return { background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0' };
    }
  };

  return (
    <div className="events-page">
      {/* Page Header */}
      <div className="page-header">
        <div>
          <h1 className="page-header-title">Placement Events & Training Modules</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', margin: '4px 0 0' }}>
            Schedule and manage upcoming guest lectures, technical workshops, training modules, and live student attendance.
          </p>
        </div>
        <div className="page-header-actions">
          <button className="btn btn-secondary" onClick={fetchEvents} title="Refresh">
            <HiOutlineRefresh /> Refresh
          </button>
          <button className="btn btn-primary" onClick={handleOpenCreateModal}>
            <HiOutlinePlus /> Add Event / Training
          </button>
        </div>
      </div>

      {/* KPI Stats Cards */}
      <div className="events-kpi-grid">
        <div className="event-kpi-card">
          <div className="event-kpi-icon" style={{ background: '#eff6ff', color: '#2563eb' }}>
            <HiOutlineCalendar />
          </div>
          <div className="event-kpi-info">
            <span className="event-kpi-label">Total Events</span>
            <span className="event-kpi-value">{stats.total}</span>
          </div>
        </div>

        <div className="event-kpi-card">
          <div className="event-kpi-icon" style={{ background: '#fef3c7', color: '#d97706' }}>
            <HiOutlineSparkles />
          </div>
          <div className="event-kpi-info">
            <span className="event-kpi-label">Upcoming Events</span>
            <span className="event-kpi-value">{stats.upcoming}</span>
          </div>
        </div>

        <div className="event-kpi-card">
          <div className="event-kpi-icon" style={{ background: '#ecfdf5', color: '#059669' }}>
            <HiOutlineUserGroup />
          </div>
          <div className="event-kpi-info">
            <span className="event-kpi-label">Registered Students</span>
            <span className="event-kpi-value">{stats.totalRegistered}</span>
          </div>
        </div>

        <div className="event-kpi-card">
          <div className="event-kpi-icon" style={{ background: '#fdf4ff', color: '#9333ea' }}>
            <HiOutlineCheck />
          </div>
          <div className="event-kpi-info">
            <span className="event-kpi-label">Overall Attendance</span>
            <span className="event-kpi-value">{stats.rate}%</span>
          </div>
        </div>
      </div>

      {/* Classification Toggle Filter (All / Events / Training) */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <div className="category-toggle-group">
          <button
            type="button"
            className={`category-toggle-btn ${categoryFilter === 'all' ? 'active' : ''}`}
            onClick={() => {
              setCategoryFilter('all');
              setTypeFilter('all');
            }}
          >
            <span>All Programs</span>
            <span className="category-count-badge">{stats.total}</span>
          </button>

          <button
            type="button"
            className={`category-toggle-btn ${categoryFilter === 'Event' ? 'active' : ''}`}
            onClick={() => {
              setCategoryFilter('Event');
              if (TRAINING_TYPES.includes(typeFilter)) setTypeFilter('all');
            }}
          >
            <span>📅 Campus Events</span>
            <span className="category-count-badge">{stats.eventsCount}</span>
          </button>

          <button
            type="button"
            className={`category-toggle-btn ${categoryFilter === 'Training' ? 'active' : ''}`}
            onClick={() => {
              setCategoryFilter('Training');
              if (EVENT_TYPES.includes(typeFilter)) setTypeFilter('all');
            }}
          >
            <span>🎓 Training Modules</span>
            <span className="category-count-badge">{stats.trainingsCount}</span>
          </button>
        </div>

        <div style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: 600 }}>
          {categoryFilter === 'Event'
            ? '📌 Filtered: Showing Campus Events (Workshops, Lectures, Seminars)'
            : categoryFilter === 'Training'
            ? '📌 Filtered: Showing Training Modules & Bootcamps'
            : '📌 Showing All Placement Events & Training Programs'}
        </div>
      </div>

      {/* Toolbar & Filters */}
      <div className="events-toolbar">
        <div className="events-toolbar-left">
          <div className="search-box">
            <HiOutlineSearch />
            <input
              type="text"
              placeholder="Search by event, chief guest, venue..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="search-input"
            />
            {search && (
              <button
                onClick={() => setSearch('')}
                style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer' }}
              >
                <HiOutlineX />
              </button>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <HiOutlineFilter style={{ color: '#64748b' }} />
            <select
              className="filter-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">All Statuses</option>
              <option value="Upcoming">Upcoming</option>
              <option value="Ongoing">Ongoing</option>
              <option value="Completed">Completed</option>
              <option value="Cancelled">Cancelled</option>
            </select>
          </div>

          <select
            className="filter-select"
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
          >
            <option value="ALL">All Departments</option>
            {ALL_DEPARTMENTS.map((d) => (
              <option key={d} value={d}>
                Dept: {d}
              </option>
            ))}
          </select>

          <select
            className="filter-select"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
          >
            {categoryFilter === 'all' && (
              <>
                <option value="all">All Types (Events & Training)</option>
                <optgroup label="📅 Campus Events">
                  {EVENT_TYPES.filter((t) => t !== 'Other').map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="🎓 Training Programs">
                  {TRAINING_TYPES.filter((t) => t !== 'Other').map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </optgroup>
                {customEventTypesInList.length > 0 && (
                  <optgroup label="✨ Custom / Other Types">
                    {customEventTypesInList.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </optgroup>
                )}
              </>
            )}

            {categoryFilter === 'Event' && (
              <>
                <option value="all">All Event Categories</option>
                {EVENT_TYPES.filter((t) => t !== 'Other').map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
                {customEventTypesInList.filter((t) => !isTrainingType(t)).length > 0 && (
                  <optgroup label="✨ Custom Events">
                    {customEventTypesInList
                      .filter((t) => !isTrainingType(t))
                      .map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                  </optgroup>
                )}
              </>
            )}

            {categoryFilter === 'Training' && (
              <>
                <option value="all">All Training Categories</option>
                {TRAINING_TYPES.filter((t) => t !== 'Other').map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
                {customEventTypesInList.filter((t) => isTrainingType(t)).length > 0 && (
                  <optgroup label="✨ Custom Trainings">
                    {customEventTypesInList
                      .filter((t) => isTrainingType(t))
                      .map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                  </optgroup>
                )}
              </>
            )}
          </select>
        </div>

        <div className="events-toolbar-right">
          <span style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: 600 }}>
            Showing <strong>{sortedEvents.length}</strong> {categoryFilter === 'Event' ? 'Events' : categoryFilter === 'Training' ? 'Training Modules' : 'Programs'}
          </span>
        </div>
      </div>

      {/* Events Grid */}
      {loading ? (
        <Loader text="Loading placement events & training schedules..." />
      ) : sortedEvents.length === 0 ? (
        <div className="empty-state" style={{ padding: '48px', textAlign: 'center' }}>
          <div className="empty-state-icon" style={{ fontSize: '2.5rem', marginBottom: '12px' }}>
            📅
          </div>
          <h3 className="empty-state-title" style={{ fontSize: '1.2rem', fontWeight: 700 }}>
            {categoryFilter === 'Event'
              ? 'No Campus Events Found'
              : categoryFilter === 'Training'
              ? 'No Training Modules Found'
              : 'No Placement Events Found'}
          </h3>
          <p className="empty-state-text" style={{ color: '#64748b', maxWidth: '440px', margin: '6px auto 18px' }}>
            No sessions match the current search filters. Click "Add Event / Training" to schedule a lecture or training session.
          </p>
          <button className="btn btn-primary" onClick={handleOpenCreateModal}>
            <HiOutlinePlus /> Create First Event / Training
          </button>
        </div>
      ) : (
        <div className="events-grid">
          {sortedEvents.map((evt) => {
            const dateObj = evt.eventDate ? new Date(evt.eventDate) : new Date();
            const monthStr = dateObj.toLocaleString('en-US', { month: 'short' });
            const dayStr = dateObj.getDate();
            const yearStr = dateObj.getFullYear();

            const isMultiDay = evt.isMultiDay && evt.endDate;
            const endDateObj = isMultiDay ? new Date(evt.endDate) : null;
            const endMonthStr = endDateObj ? endDateObj.toLocaleString('en-US', { month: 'short' }) : '';
            const endDayStr = endDateObj ? endDateObj.getDate() : '';
            const dateRangeLabel = isMultiDay
              ? (monthStr === endMonthStr ? `${monthStr} ${dayStr} – ${endDayStr}, ${yearStr}` : `${monthStr} ${dayStr} – ${endMonthStr} ${endDayStr}, ${yearStr}`)
              : `${monthStr} ${dayStr}, ${yearStr}`;

            const isUpcoming = evt.status === 'Upcoming';
            const total = evt.attendance ? evt.attendance.length : 0;
            const present = isUpcoming ? 0 : (evt.attendance ? evt.attendance.filter((a) => a.status === 'Present').length : 0);
            const pct = isUpcoming ? 0 : (total > 0 ? Math.round((present / total) * 100) : 0);

            const isTrainingType = evt.eventType?.toLowerCase().includes('training') || evt.eventType === 'Bootcamp' || evt.eventType === 'Workshop';

            return (
              <div key={evt._id} className="event-card">
                {/* Card Header with Date Badge & Title */}
                <div className="event-card-header">
                  <div className="event-date-badge" style={{ minWidth: isMultiDay ? '64px' : '56px' }}>
                    <span className="month">{monthStr}</span>
                    <span className="day" style={{ fontSize: isMultiDay ? '1.05rem' : '1.35rem', lineHeight: 1.1 }}>
                      {isMultiDay ? `${dayStr}–${endDayStr}` : dayStr}
                    </span>
                    <span className="year">{yearStr}</span>
                  </div>

                  <div className="event-title-wrap">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span className="event-type-pill" style={getTypePillStyle(evt.eventType)}>
                        {evt.eventType}
                      </span>
                      <span className="event-type-pill" style={getStatusBadgeStyle(evt.status)}>
                        {evt.status}
                      </span>
                      {isMultiDay && (
                        <span
                          style={{
                            fontSize: '0.68rem',
                            fontWeight: 800,
                            padding: '2px 8px',
                            borderRadius: '6px',
                            background: '#fef3c7',
                            color: '#b45309',
                            border: '1px solid #fde68a',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          🗓️ {evt.durationDays ? `${evt.durationDays} Days / ${evt.durationDays >= 6 ? Math.round(evt.durationDays / 6) + ' Wk' : evt.durationDays + 'D'}` : 'Multi-Day'}
                        </span>
                      )}
                    </div>
                    <h3
                      className="event-card-title"
                      onClick={() => setViewingEvent(evt)}
                      title="Click to view complete details"
                      style={{ cursor: 'pointer' }}
                    >
                      {evt.title}
                    </h3>
                  </div>
                </div>

                {/* Card Body */}
                <div className="event-card-body">
                  {/* Chief Guest / Resource Person Spotlight */}
                  <div
                    className="chief-guest-box"
                    onClick={() => setViewingEvent(evt)}
                    title="Click to view resource person & session details"
                    style={{ cursor: 'pointer' }}
                  >
                    <div className="chief-guest-avatar">
                      {evt.chiefGuest
                        ? evt.chiefGuest
                            .split(' ')
                            .map((n) => n[0])
                            .join('')
                            .slice(0, 2)
                            .toUpperCase()
                        : 'RP'}
                    </div>
                    <div className="chief-guest-details" style={{ flex: 1, minWidth: 0 }}>
                      <span className="chief-guest-label">
                        {isTrainingType ? '⭐ Resource Person / Trainer' : '⭐ Chief Guest / Keynote Speaker'}
                      </span>
                      <span className="chief-guest-name">{evt.chiefGuest}</span>
                      <span className="chief-guest-sub">
                        {evt.chiefGuestDesignation || 'Invited Industry Expert'}
                        {evt.chiefGuestCompany ? ` • ${evt.chiefGuestCompany}` : ''}
                      </span>
                      {evt.chiefGuestBio && (
                        <p style={{ margin: '4px 0 0', fontSize: '0.74rem', color: '#64748b', lineHeight: 1.3 }}>
                          {evt.chiefGuestBio}
                        </p>
                      )}
                      {(evt.chiefGuestEmail || evt.chiefGuestPhone || evt.chiefGuestLinkedin) && (
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '6px', fontSize: '0.72rem', color: '#475569' }}>
                          {evt.chiefGuestEmail && <span>✉️ {evt.chiefGuestEmail}</span>}
                          {evt.chiefGuestPhone && <span>📞 {evt.chiefGuestPhone}</span>}
                          {evt.chiefGuestLinkedin && (
                            <a
                              href={evt.chiefGuestLinkedin}
                              target="_blank"
                              rel="noreferrer"
                              style={{ color: '#0284c7', textDecoration: 'none', fontWeight: 600 }}
                            >
                              🔗 LinkedIn
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Date, Time & Venue */}
                  <div className="event-info-list">
                    {isMultiDay && (
                      <div className="event-info-item" style={{ color: '#b45309', fontWeight: 600 }}>
                        <HiOutlineCalendar style={{ color: '#d97706' }} />
                        <span><strong>Duration:</strong> {dateRangeLabel} ({evt.durationDays || 'Multi'} Days Program)</span>
                      </div>
                    )}
                    <div className="event-info-item">
                      <HiOutlineClock />
                      <span>
                        {isMultiDay ? <strong>Daily Sessions: </strong> : null}
                        {evt.startTime} – {evt.endTime || 'Wrap up'}
                      </span>
                    </div>
                    {isMultiDay && evt.dailyTimingNote && (
                      <div style={{ fontSize: '0.72rem', color: '#64748b', fontStyle: 'italic', paddingLeft: '20px', marginTop: '-4px' }}>
                        ℹ️ {evt.dailyTimingNote}
                      </div>
                    )}
                    <div className="event-info-item">
                      <HiOutlineLocationMarker />
                      <span><strong>Venue:</strong> {evt.venue}</span>
                    </div>
                  </div>

                  {/* Prerequisites if any */}
                  {evt.prerequisites && (
                    <div style={{ fontSize: '0.75rem', background: '#f8fafc', padding: '6px 10px', borderRadius: '6px', border: '1px solid #e2e8f0', color: '#475569' }}>
                      <strong>📌 Pre-requisites:</strong> {evt.prerequisites}
                    </div>
                  )}

                  {/* Target Departments */}
                  <div>
                    <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                      Eligible Departments:
                    </span>
                    <div className="event-depts-wrap" style={{ marginTop: '4px' }}>
                      {evt.departments?.map((d) => (
                        <span key={d} className="dept-pill">
                          {d}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Attendance Progress Tracker */}
                  {isUpcoming ? (
                    <div className="event-attendance-progress" style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '10px 12px' }}>
                      <div className="attendance-progress-header" style={{ marginBottom: 0 }}>
                        <span style={{ fontSize: '0.76rem', color: '#475569', fontWeight: 600 }}>👥 Assigned Students</span>
                        <span style={{ fontSize: '0.78rem', color: '#0b1d37', fontWeight: 700 }}>
                          <strong>{total}</strong> Enrolled (Dept Assigned)
                        </span>
                      </div>
                      <div style={{ fontSize: '0.72rem', color: '#94a3b8', fontStyle: 'italic', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <span>🔒</span> Attendance opens on event date (Upcoming)
                      </div>
                    </div>
                  ) : (
                    <div className="event-attendance-progress">
                      <div className="attendance-progress-header">
                        <span>Live Attendance</span>
                        <span>
                          <strong>{present}</strong> / {total} Attended ({pct}%)
                        </span>
                      </div>
                      <div className="attendance-bar-bg">
                        <div className="attendance-bar-fill" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  )}
                </div>

                {/* Card Footer Actions */}
                <div className="event-card-footer">
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => setViewingEvent(evt)}
                      title="View Event & Resource Person Details"
                      style={{ gap: '4px' }}
                    >
                      <HiOutlineEye /> Details
                    </button>
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleOpenEditModal(evt)}
                      title="Edit Event"
                    >
                      <HiOutlinePencilAlt /> Edit
                    </button>
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={() => setDeleteEventId(evt._id)}
                      title="Delete Event"
                      style={{ padding: '6px 10px' }}
                    >
                      <HiOutlineTrash />
                    </button>
                  </div>

                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => handleOpenAttendance(evt)}
                    style={{ gap: '6px' }}
                  >
                    <HiOutlineUserGroup /> {isUpcoming ? `Roster (${total})` : `Attendance (${total})`}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ========================================================================= */}
      {/* ADD / EDIT EVENT MODAL (Portalled to document.body)                       */}
      {/* ========================================================================= */}
      {showEventModal &&
        createPortal(
          <div className="form-overlay" onClick={() => setShowEventModal(false)}>
            <div
              className="form-modal form-modal-lg"
              onClick={(e) => e.stopPropagation()}
              style={{ width: 'min(760px, 95vw)', maxWidth: '760px' }}
            >
              <div className="form-header">
                <h3 className="form-title">
                  {editingEventId ? 'Edit Event / Training Module' : 'Add New Event or Training Session'}
                </h3>
                <button
                  type="button"
                  className="form-close"
                  onClick={() => setShowEventModal(false)}
                >
                  <HiOutlineX />
                </button>
              </div>

              <form onSubmit={handleSubmitEvent} style={{ width: '100%', overflow: 'hidden' }}>
                <div
                  className="form-body"
                  style={{
                    maxHeight: '74vh',
                    overflowY: 'auto',
                    overflowX: 'hidden',
                    width: '100%',
                    boxSizing: 'border-box',
                    padding: '22px 26px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '18px',
                  }}
                >
                  
                  {/* --- Section 1: Overview & Schedule --- */}
                  <div style={{ borderBottom: '1px solid #f1f5f9', paddingBottom: '16px', width: '100%' }}>
                    <h4 style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--accent-start, #0b1d37)', margin: '0 0 12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span>🎯</span> {moduleCategory === 'Training' ? 'Training Program Overview' : 'Campus Event Overview'}
                    </h4>

                    {/* FIRST FIELD: Select Classification (Event or Training) */}
                    <div
                      style={{
                        marginBottom: '16px',
                        background: '#f8fafc',
                        padding: '12px 14px',
                        borderRadius: '12px',
                        border: '1px solid #e2e8f0',
                        width: '100%',
                        boxSizing: 'border-box',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', flexWrap: 'wrap', gap: '6px' }}>
                        <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#0b1d37' }}>
                          📌 Program Classification *
                        </span>
                        <span style={{ fontSize: '0.72rem', color: '#64748b' }}>
                          Select whether this is a Campus Event or a Training Program
                        </span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', width: '100%' }}>
                        <button
                          type="button"
                          onClick={() => handleCategoryChange('Event')}
                          style={{
                            padding: '12px 14px',
                            borderRadius: '10px',
                            border: moduleCategory === 'Event' ? '2px solid #0b1d37' : '1px solid #cbd5e1',
                            background: moduleCategory === 'Event' ? '#ffffff' : '#f8fafc',
                            cursor: 'pointer',
                            textAlign: 'left',
                            boxShadow: moduleCategory === 'Event' ? '0 2px 8px rgba(11,29,55,0.08)' : 'none',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '12px',
                            transition: 'all 0.15s ease',
                          }}
                        >
                          <span style={{ fontSize: '1.4rem' }}>📅</span>
                          <div>
                            <div style={{ fontWeight: 800, fontSize: '0.88rem', color: moduleCategory === 'Event' ? '#0b1d37' : '#475569' }}>
                              Campus Event
                            </div>
                            <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '2px' }}>
                              Workshop, Guest Lecture, Seminar, Hackathon, Webinar
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleCategoryChange('Training')}
                          style={{
                            padding: '12px 14px',
                            borderRadius: '10px',
                            border: moduleCategory === 'Training' ? '2px solid #0b1d37' : '1px solid #cbd5e1',
                            background: moduleCategory === 'Training' ? '#ffffff' : '#f8fafc',
                            cursor: 'pointer',
                            textAlign: 'left',
                            boxShadow: moduleCategory === 'Training' ? '0 2px 8px rgba(11,29,55,0.08)' : 'none',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '12px',
                            transition: 'all 0.15s ease',
                          }}
                        >
                          <span style={{ fontSize: '1.4rem' }}>🎓</span>
                          <div>
                            <div style={{ fontWeight: 800, fontSize: '0.88rem', color: moduleCategory === 'Training' ? '#0b1d37' : '#475569' }}>
                              Training Program
                            </div>
                            <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '2px' }}>
                              Technical, Aptitude, Soft Skills, Bootcamp, Mock Drive
                            </div>
                          </div>
                        </button>
                      </div>
                    </div>

                    {/* Title */}
                    <div className="form-group" style={{ marginBottom: '14px', width: '100%' }}>
                      <label className="form-label required">
                        {moduleCategory === 'Training' ? 'Training Program Title' : 'Event Title'}
                      </label>
                      <input
                        className="form-input"
                        required
                        placeholder={
                          moduleCategory === 'Training'
                            ? 'e.g. Masterclass on System Design & Full-Stack Deployment'
                            : 'e.g. Annual Tech Symposium & Guest Lecture on AI Trends'
                        }
                        value={form.title}
                        onChange={(e) => setForm({ ...form, title: e.target.value })}
                      />
                    </div>

                    {/* Event Type & Status */}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: form.eventType === 'Other' ? '10px' : '14px', width: '100%' }}>
                      <div className="form-group">
                        <label className="form-label required">
                          {moduleCategory === 'Training' ? 'Training Category' : 'Event Category / Type'}
                        </label>
                        <select
                          className="form-select"
                          value={form.eventType}
                          onChange={(e) => setForm({ ...form, eventType: e.target.value })}
                        >
                          {(moduleCategory === 'Training' ? TRAINING_TYPES : EVENT_TYPES).map((t) => (
                            <option key={t} value={t}>
                              {t === 'Other' ? 'Others (Specify Custom Name)' : t}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="form-group">
                        <label className="form-label">Status</label>
                        <select
                          className="form-select"
                          value={form.status}
                          onChange={(e) => setForm({ ...form, status: e.target.value })}
                        >
                          <option value="Upcoming">Upcoming</option>
                          <option value="Ongoing">Ongoing</option>
                          <option value="Completed">Completed</option>
                          <option value="Cancelled">Cancelled</option>
                        </select>
                      </div>
                    </div>

                    {/* Custom Category / Name input if Others is selected */}
                    {form.eventType === 'Other' && (
                      <div
                        className="form-group"
                        style={{
                          marginBottom: '14px',
                          width: '100%',
                          background: '#fffdf5',
                          padding: '12px 14px',
                          borderRadius: '10px',
                          border: '1.5px dashed #c59e51',
                          boxSizing: 'border-box',
                        }}
                      >
                        <label
                          className="form-label required"
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            color: '#0b1d37',
                            fontWeight: 700,
                            marginBottom: '6px',
                          }}
                        >
                          <span>✍️ Enter Custom {moduleCategory === 'Training' ? 'Training' : 'Event'} Name / Category</span>
                          <span style={{ fontSize: '0.72rem', color: '#b45309', fontWeight: 600 }}>Type your custom name below</span>
                        </label>
                        <input
                          type="text"
                          className="form-input"
                          placeholder={
                            moduleCategory === 'Training'
                              ? 'e.g. AWS Certification Bootcamp, Full Stack Immersion'
                              : 'e.g. Industrial Visit, Panel Discussion, Code-A-Thon'
                          }
                          value={form.customEventType}
                          onChange={(e) => setForm({ ...form, customEventType: e.target.value })}
                          required
                          autoFocus
                        />
                      </div>
                    )}

                    {/* Schedule / Duration Mode Toggle */}
                    <div
                      style={{
                        marginBottom: '14px',
                        background: '#f8fafc',
                        padding: '14px 16px',
                        borderRadius: '12px',
                        border: '1px solid #e2e8f0',
                        width: '100%',
                        boxSizing: 'border-box',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', flexWrap: 'wrap', gap: '6px' }}>
                        <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#0b1d37' }}>
                          🗓️ Event Schedule & Duration Mode
                        </span>
                        <span style={{ fontSize: '0.72rem', color: '#64748b' }}>
                          Select single session or multi-day program
                        </span>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', width: '100%' }}>
                        <button
                          type="button"
                          onClick={() => setForm({ ...form, isMultiDay: false, scheduleType: 'Single Day' })}
                          style={{
                            padding: '12px 14px',
                            borderRadius: '10px',
                            border: !form.isMultiDay ? '2px solid #0b1d37' : '1px solid #cbd5e1',
                            background: !form.isMultiDay ? '#ffffff' : '#f8fafc',
                            cursor: 'pointer',
                            textAlign: 'left',
                            boxShadow: !form.isMultiDay ? '0 2px 8px rgba(11,29,55,0.08)' : 'none',
                          }}
                        >
                          <div style={{ fontWeight: 800, fontSize: '0.86rem', color: !form.isMultiDay ? '#0b1d37' : '#475569' }}>
                            📅 Single Day Event
                          </div>
                          <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '3px' }}>
                            Conducted on a specific date & time slot
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            let end = form.endDate;
                            if (!end && form.eventDate) {
                              const d = new Date(form.eventDate);
                              d.setDate(d.getDate() + 5);
                              end = d.toISOString().split('T')[0];
                            }
                            setForm({
                              ...form,
                              isMultiDay: true,
                              scheduleType: 'Multi-Day Training',
                              endDate: end || '',
                              durationDays: form.durationDays && form.durationDays > 1 ? form.durationDays : 6,
                            });
                          }}
                          style={{
                            padding: '12px 14px',
                            borderRadius: '10px',
                            border: form.isMultiDay ? '2px solid #c59e51' : '1px solid #cbd5e1',
                            background: form.isMultiDay ? '#fffdfa' : '#f8fafc',
                            cursor: 'pointer',
                            textAlign: 'left',
                            boxShadow: form.isMultiDay ? '0 2px 8px rgba(197,158,81,0.18)' : 'none',
                          }}
                        >
                          <div style={{ fontWeight: 800, fontSize: '0.86rem', color: form.isMultiDay ? '#b45309' : '#475569' }}>
                            🗓️ Multi-Day / 1-Week Training Program
                          </div>
                          <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '3px' }}>
                            Spans multiple days with recurring daily timing
                          </div>
                        </button>
                      </div>

                      {/* If Multi-Day, show quick preset buttons */}
                      {form.isMultiDay && (
                        <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: '1px dashed #cbd5e1' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', flexWrap: 'wrap', gap: '6px' }}>
                            <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>
                              ⚡ Quick Duration Presets:
                            </span>
                            {form.durationDays && (
                              <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#b45309', background: '#fef3c7', padding: '2px 8px', borderRadius: '6px' }}>
                                Duration: {form.durationDays} Days ({form.durationDays >= 6 ? Math.round(form.durationDays / 6) + ' Wk' : form.durationDays + ' D'})
                              </span>
                            )}
                          </div>
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            {[
                              { label: '⚡ 1 Week (6 Days Mon–Sat)', days: 6 },
                              { label: '⚡ 5 Days (Mon–Fri)', days: 5 },
                              { label: '⚡ 3 Days Workshop', days: 3 },
                              { label: '⚡ 2 Weeks (12 Days)', days: 12 },
                            ].map((preset) => (
                              <button
                                key={preset.days}
                                type="button"
                                onClick={() => {
                                  const start = form.eventDate ? new Date(form.eventDate) : new Date();
                                  const end = new Date(start);
                                  end.setDate(end.getDate() + (preset.days - 1));
                                  const startStr = form.eventDate || start.toISOString().split('T')[0];
                                  const endStr = end.toISOString().split('T')[0];
                                  const newStatus = form.status === 'Cancelled' ? 'Cancelled' : computeEventStatus({
                                    eventDate: startStr,
                                    endDate: endStr,
                                    isMultiDay: true,
                                    startTime: form.startTime,
                                    endTime: form.endTime,
                                    status: form.status,
                                  });
                                  setForm({
                                    ...form,
                                    isMultiDay: true,
                                    eventDate: startStr,
                                    endDate: endStr,
                                    durationDays: preset.days,
                                    scheduleType: preset.label.replace('⚡ ', ''),
                                    status: newStatus,
                                  });
                                }}
                                style={{
                                  fontSize: '0.72rem',
                                  padding: '5px 12px',
                                  borderRadius: '6px',
                                  border: form.durationDays === preset.days ? '1.5px solid #b45309' : '1px solid #cbd5e1',
                                  background: form.durationDays === preset.days ? '#fef3c7' : '#ffffff',
                                  color: form.durationDays === preset.days ? '#92400e' : '#334155',
                                  fontWeight: 700,
                                  cursor: 'pointer',
                                }}
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Date Row (2 columns if multi-day, 1 column if single-day) */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: form.isMultiDay ? '1fr 1fr' : '1fr',
                        gap: '14px',
                        marginBottom: '14px',
                        width: '100%',
                      }}
                    >
                      <div className="form-group">
                        <label className="form-label required">
                          {form.isMultiDay ? 'Training Start Date' : 'Event Date'}
                        </label>
                        <input
                          type="date"
                          className="form-input"
                          required
                          value={form.eventDate}
                          onChange={(e) => {
                            const newStart = e.target.value;
                            let newEnd = form.endDate;
                            let dur = form.durationDays;
                            if (form.isMultiDay && newStart) {
                              if (dur && dur > 1) {
                                const d = new Date(newStart);
                                d.setDate(d.getDate() + (dur - 1));
                                newEnd = d.toISOString().split('T')[0];
                              } else if (newEnd && newEnd < newStart) {
                                newEnd = newStart;
                              }
                            }
                            const newStatus = form.status === 'Cancelled' ? 'Cancelled' : computeEventStatus({
                              eventDate: newStart,
                              endDate: newEnd,
                              isMultiDay: form.isMultiDay,
                              startTime: form.startTime,
                              endTime: form.endTime,
                              status: form.status,
                            });
                            setForm({ ...form, eventDate: newStart, endDate: newEnd, status: newStatus });
                          }}
                        />
                      </div>

                      {form.isMultiDay && (
                        <div className="form-group">
                          <label className="form-label required">Training End Date</label>
                          <input
                            type="date"
                            className="form-input"
                            required={form.isMultiDay}
                            value={form.endDate}
                            min={form.eventDate}
                            onChange={(e) => {
                              const newEnd = e.target.value;
                              let dur = form.durationDays;
                              if (form.eventDate && newEnd) {
                                const s = new Date(form.eventDate);
                                const en = new Date(newEnd);
                                dur = Math.max(1, Math.round((en - s) / (1000 * 60 * 60 * 24)) + 1);
                              }
                              const newStatus = form.status === 'Cancelled' ? 'Cancelled' : computeEventStatus({
                                eventDate: form.eventDate,
                                endDate: newEnd,
                                isMultiDay: form.isMultiDay,
                                startTime: form.startTime,
                                endTime: form.endTime,
                                status: form.status,
                              });
                              setForm({ ...form, endDate: newEnd, durationDays: dur, status: newStatus });
                            }}
                          />
                        </div>
                      )}
                    </div>

                    {/* Time Row (2 columns: Start Time & End Time) */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: '14px',
                        marginBottom: '14px',
                        width: '100%',
                      }}
                    >
                      <div className="form-group">
                        <label className="form-label required">
                          {form.isMultiDay ? 'Daily Session Start Time' : 'Start Time'}
                        </label>
                        <input
                          className="form-input"
                          required
                          placeholder="09:30 AM"
                          value={form.startTime}
                          onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                        />
                      </div>

                      <div className="form-group">
                        <label className="form-label">
                          {form.isMultiDay ? 'Daily Session End Time' : 'End Time'}
                        </label>
                        <input
                          className="form-input"
                          placeholder="04:30 PM"
                          value={form.endTime}
                          onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                        />
                      </div>
                    </div>

                    {form.isMultiDay && (
                      <div className="form-group" style={{ marginBottom: '14px', width: '100%' }}>
                        <label className="form-label">Daily Timing / Routine Note</label>
                        <input
                          className="form-input"
                          placeholder="e.g. Daily Sessions: 09:30 AM – 04:30 PM (Lunch break: 12:45 – 01:45 PM)"
                          value={form.dailyTimingNote}
                          onChange={(e) => setForm({ ...form, dailyTimingNote: e.target.value })}
                        />
                      </div>
                    )}

                    {/* Venue & Capacity Row */}
                    <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '14px', width: '100%' }}>
                      <div className="form-group">
                        <label className="form-label required">Venue / Room / Platform</label>
                        <input
                          className="form-input"
                          required
                          placeholder="e.g. Main Auditorium / CSE Lab 3 / Online Google Meet"
                          value={form.venue}
                          onChange={(e) => setForm({ ...form, venue: e.target.value })}
                        />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Max Seat Capacity</label>
                        <input
                          type="number"
                          className="form-input"
                          placeholder="150"
                          value={form.maxParticipants}
                          onChange={(e) => setForm({ ...form, maxParticipants: e.target.value })}
                        />
                      </div>
                    </div>
                  </div>

                  {/* --- Section 2: Resource Person Details --- */}
                  <div style={{ borderBottom: '1px solid #f1f5f9', paddingBottom: '14px' }}>
                    <h4 style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--accent-start, #0b1d37)', margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span>👤</span> Resource Person / Trainer / Chief Guest Details
                    </h4>

                    {/* Name & Designation */}
                    <div className="form-row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '12px' }}>
                      <div className="form-group">
                        <label className="form-label required">Resource Person Name</label>
                        <input
                          className="form-input"
                          required
                          placeholder="e.g. Dr. K. Senthil Nathan / Mr. Rajesh Kumar"
                          value={form.chiefGuest}
                          onChange={(e) => setForm({ ...form, chiefGuest: e.target.value })}
                        />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Designation / Role</label>
                        <input
                          className="form-input"
                          placeholder="e.g. Principal Cloud Architect / Master Placement Trainer"
                          value={form.chiefGuestDesignation}
                          onChange={(e) => setForm({ ...form, chiefGuestDesignation: e.target.value })}
                        />
                      </div>
                    </div>

                    {/* Organization & LinkedIn */}
                    <div className="form-row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '12px' }}>
                      <div className="form-group">
                        <label className="form-label">Company / Organization</label>
                        <input
                          className="form-input"
                          placeholder="e.g. Amazon Web Services / Zoho Corp / Cognizant"
                          value={form.chiefGuestCompany}
                          onChange={(e) => setForm({ ...form, chiefGuestCompany: e.target.value })}
                        />
                      </div>
                      <div className="form-group">
                        <label className="form-label">LinkedIn Profile URL</label>
                        <input
                          className="form-input"
                          placeholder="https://linkedin.com/in/username"
                          value={form.chiefGuestLinkedin}
                          onChange={(e) => setForm({ ...form, chiefGuestLinkedin: e.target.value })}
                        />
                      </div>
                    </div>

                    {/* Email & Phone */}
                    <div className="form-row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '12px' }}>
                      <div className="form-group">
                        <label className="form-label">Contact Email</label>
                        <input
                          type="email"
                          className="form-input"
                          placeholder="e.g. trainer@organization.com"
                          value={form.chiefGuestEmail}
                          onChange={(e) => setForm({ ...form, chiefGuestEmail: e.target.value })}
                        />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Contact Phone / WhatsApp</label>
                        <input
                          className="form-input"
                          placeholder="+91 98765 43210"
                          value={form.chiefGuestPhone}
                          onChange={(e) => setForm({ ...form, chiefGuestPhone: e.target.value })}
                        />
                      </div>
                    </div>

                    {/* Bio / Expertise */}
                    <div className="form-group">
                      <label className="form-label">Resource Person Profile & Key Credentials</label>
                      <textarea
                        className="form-textarea"
                        rows="2"
                        placeholder="Brief summary of experience, notable achievements, company background..."
                        value={form.chiefGuestBio}
                        onChange={(e) => setForm({ ...form, chiefGuestBio: e.target.value })}
                      />
                    </div>
                  </div>

                  {/* --- Section 3: Eligibility & Requirements --- */}
                  <div>
                    <h4 style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--accent-start, #0b1d37)', margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span>🎓</span> Eligibility & Training Syllabus
                    </h4>

                    {/* Eligible Departments */}
                    <div className="form-group" style={{ marginBottom: '12px' }}>
                      <label className="form-label required">
                        Eligible Departments ({form.departments.length} selected)
                      </label>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '6px' }}>
                        {ALL_DEPARTMENTS.map((dept) => {
                          const active = form.departments.includes(dept);
                          return (
                            <button
                              key={dept}
                              type="button"
                              onClick={() => handleDepartmentToggle(dept)}
                              style={{
                                padding: '5px 12px',
                                borderRadius: '18px',
                                fontSize: '0.78rem',
                                fontWeight: 700,
                                cursor: 'pointer',
                                border: active ? '1px solid #0b1d37' : '1px solid #cbd5e1',
                                background: active ? '#0b1d37' : '#f8fafc',
                                color: active ? '#ffffff' : '#475569',
                                transition: 'all 0.15s ease',
                              }}
                            >
                              {active ? '✓ ' : ''}
                              {dept}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Eligible Batches */}
                    <div className="form-group" style={{ marginBottom: '12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                        <label className="form-label" style={{ margin: 0 }}>Target Batches</label>
                        <span style={{ fontSize: '0.72rem', color: '#059669', fontWeight: 600 }}>
                          ✓ Available Enrolled Batches Only
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '6px' }}>
                        {displayBatches.map((b) => {
                          const active = form.eligibleBatches.includes(b);
                          return (
                            <button
                              key={b}
                              type="button"
                              onClick={() => handleBatchToggle(b)}
                              style={{
                                padding: '6px 14px',
                                borderRadius: '16px',
                                fontSize: '0.78rem',
                                fontWeight: 700,
                                cursor: 'pointer',
                                border: active ? '1.5px solid #c59e51' : '1px solid #cbd5e1',
                                background: active ? 'rgba(197, 158, 81, 0.15)' : '#f8fafc',
                                color: active ? '#b45309' : '#475569',
                                transition: 'all 0.15s ease',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                              }}
                            >
                              {active ? '✓ ' : ''}
                              {getBatchLabel(b)}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Pre-requisites */}
                    <div className="form-group" style={{ marginBottom: '12px' }}>
                      <label className="form-label">Pre-requisites / Student Requirements</label>
                      <input
                        className="form-input"
                        placeholder="e.g. Bring personal laptop with Node.js and VS Code installed, basic SQL knowledge"
                        value={form.prerequisites}
                        onChange={(e) => setForm({ ...form, prerequisites: e.target.value })}
                      />
                    </div>

                    {/* Description / Agenda */}
                    <div className="form-group" style={{ marginBottom: '12px' }}>
                      <label className="form-label">Detailed Agenda & Takeaways</label>
                      <textarea
                        className="form-textarea"
                        rows="3"
                        placeholder="Outline modules covered, hands-on activities, interview preparation topics..."
                        value={form.description}
                        onChange={(e) => setForm({ ...form, description: e.target.value })}
                      />
                    </div>

                    {/* Auto-register option for new event */}
                    {!editingEventId && (
                      <div
                        style={{
                          background: '#f8fafc',
                          border: '1px solid #e2e8f0',
                          borderRadius: '10px',
                          padding: '12px 14px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '10px',
                        }}
                      >
                        <input
                          type="checkbox"
                          id="autoReg"
                          checked={form.autoRegisterEligible}
                          onChange={(e) => setForm({ ...form, autoRegisterEligible: e.target.checked })}
                          style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                        />
                        <label htmlFor="autoReg" style={{ fontSize: '0.85rem', color: '#1e293b', cursor: 'pointer', fontWeight: 500 }}>
                          Auto-populate attendance roster with eligible students from selected departments
                        </label>
                      </div>
                    )}
                  </div>
                </div>

                <div className="form-footer">
                  <button type="button" className="btn btn-secondary" onClick={() => setShowEventModal(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={savingEvent}>
                    {savingEvent ? 'Saving...' : editingEventId ? 'Update Event / Training' : 'Create Event / Training'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* ========================================================================= */}
      {/* ATTENDANCE ROSTER & MARKING MODAL (Portalled to document.body)            */}
      {/* ========================================================================= */}
      {activeEvent &&
        createPortal(
          <div className="attendance-overlay" onClick={() => setActiveEvent(null)}>
            <div className="attendance-modal" onClick={(e) => e.stopPropagation()}>
              {/* Modal Header */}
              <div className="attendance-modal-header">
                <div className="attendance-header-left">
                  <div className="attendance-header-icon">
                    <HiOutlineUserGroup />
                  </div>
                  <div className="attendance-header-text">
                    <h2>{activeEvent.title}</h2>
                    <div className="attendance-header-sub">
                      <span><strong>Speaker:</strong> {activeEvent.chiefGuest} ({activeEvent.chiefGuestCompany || 'Guest'})</span>
                      <span>•</span>
                      <span><strong>Venue:</strong> {activeEvent.venue}</span>
                      <span>•</span>
                      <span>
                        <strong>Date / Schedule:</strong>{' '}
                        {activeEvent.isMultiDay && activeEvent.endDate
                          ? `${new Date(activeEvent.eventDate).toLocaleDateString('en-IN')} – ${new Date(activeEvent.endDate).toLocaleDateString('en-IN')} (${activeEvent.durationDays || 'Multi'} Days Program • Daily: ${activeEvent.startTime})`
                          : `${activeEvent.eventDate ? new Date(activeEvent.eventDate).toLocaleDateString('en-IN') : '-'} (${activeEvent.startTime})`}
                      </span>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => setViewingEvent(activeEvent)}
                    title="View Full Event & Speaker Details"
                    style={{ gap: '4px' }}
                  >
                    <HiOutlineInformationCircle /> Details
                  </button>
                  <button
                    className="sd-close-btn"
                    onClick={() => setActiveEvent(null)}
                    title="Close Attendance"
                  >
                    <HiOutlineX />
                  </button>
                </div>
              </div>

              {/* Stats Ribbon */}
              <div className="attendance-stats-ribbon">
                {activeEvent.status === 'Upcoming' ? (
                  <div className="attendance-metric-chips">
                    <span className="metric-chip total">
                      Total Assigned: <strong>{activeEvent.attendance?.length || 0}</strong>
                    </span>
                    <span className="metric-chip" style={{ background: '#fef3c7', color: '#b45309', border: '1px solid #fde68a' }}>
                      Status: <strong>Upcoming</strong>
                    </span>
                    <span className="metric-chip" style={{ background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0' }}>
                      Attendance: <strong>None (Not Started)</strong>
                    </span>
                  </div>
                ) : activeEvent.isMultiDay && activeDates.length > 1 ? (
                  <div className="attendance-metric-chips">
                    <span className="metric-chip total">
                      Total Enrolled: <strong>{activeEvent.attendance?.length || 0}</strong>
                    </span>
                    {isCurrentDateFuture ? (
                      <span className="metric-chip" style={{ background: '#f1f5f9', color: '#475569', border: '1.5px solid #cbd5e1' }}>
                        Selected Day: <strong>🔒 Upcoming (Opens {formatDateBadge(selectedAttendanceDate)})</strong>
                      </span>
                    ) : isCurrentDateLeave ? (
                      <span className="metric-chip" style={{ background: '#fffbeb', color: '#b45309', border: '1.5px solid #fde68a' }}>
                        Selected Day: <strong>🏖️ Leave Day (No Training)</strong>
                      </span>
                    ) : (
                      <>
                        <span className="metric-chip present">
                          Present (Day {currentDayIndex + 1}): <strong>{dayStats.present}</strong>
                        </span>
                        <span className="metric-chip absent">
                          Absent (Day {currentDayIndex + 1}): <strong>{dayStats.absent}</strong>
                        </span>
                        <span className="metric-chip rate">
                          Day Rate: <strong>{dayStats.rate}%</strong>
                        </span>
                      </>
                    )}
                    <span className="metric-chip" style={{ background: '#ecfdf5', color: '#065f46', border: '1px solid #a7f3d0' }}>
                      Conducted So Far: <strong>{activeConductedSoFar.length} of {activeConductedDates.length} Days</strong>
                    </span>
                    {activeLeaveDates.length > 0 && (
                      <span className="metric-chip" style={{ background: '#fffbeb', color: '#92400e', border: '1px solid #fef08a' }}>
                        Leave: <strong>{activeLeaveDates.length} Days</strong>
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="attendance-metric-chips">
                    <span className="metric-chip total">
                      Total Registered: <strong>{activeEvent.attendance?.length || 0}</strong>
                    </span>
                    <span className="metric-chip present">
                      Present: <strong>{activeEvent.attendance?.filter((a) => a.status === 'Present').length || 0}</strong>
                    </span>
                    <span className="metric-chip absent">
                      Absent: <strong>{activeEvent.attendance?.filter((a) => a.status === 'Absent').length || 0}</strong>
                    </span>
                    <span className="metric-chip rate">
                      Attendance Rate: <strong>{activeEvent.attendancePercentage || 0}%</strong>
                    </span>
                  </div>
                )}

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button className="btn btn-secondary btn-sm" onClick={handleExportExcel} title="Download Excel">
                    <HiOutlineDownload /> Excel
                  </button>
                  <button className="btn btn-secondary btn-sm" onClick={handleExportPDF} title="Download PDF">
                    <HiOutlineDocumentText /> PDF
                  </button>
                </div>
              </div>

              {/* Modal Body */}
              <div className="attendance-modal-body">
                {activeEvent.status === 'Upcoming' && (
                  <div
                    style={{
                      background: '#eff6ff',
                      border: '1px solid #bfdbfe',
                      borderRadius: '10px',
                      padding: '12px 16px',
                      marginBottom: '16px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '12px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <span style={{ fontSize: '1.3rem' }}>🔒</span>
                      <div>
                        <div style={{ fontSize: '0.85rem', fontWeight: 800, color: '#1e3a8a' }}>
                          Attendance Locked for Upcoming Event
                        </div>
                        <div style={{ fontSize: '0.74rem', color: '#3b82f6', marginTop: '2px' }}>
                          Attendance can only be recorded once the event status is <strong>Ongoing</strong> or <strong>Completed</strong>. Until then, student attendance remains "None / Scheduled".
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{
                        background: '#0b1d37',
                        color: '#ffffff',
                        fontWeight: 700,
                        fontSize: '0.78rem',
                        padding: '7px 14px',
                        borderRadius: '8px',
                        border: 'none',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                      }}
                      onClick={async () => {
                        try {
                          await updateEvent(activeEvent._id, { status: 'Ongoing' });
                          toast.success('Event status changed to Ongoing! Attendance recording is now active.');
                          const updated = { ...activeEvent, status: 'Ongoing' };
                          setActiveEvent(updated);
                          fetchEvents();
                        } catch {
                          toast.error('Failed to change event status to Ongoing');
                        }
                      }}
                    >
                      ▶ Start Event (Set Ongoing)
                    </button>
                  </div>
                )}

                {/* Multi-Day Training Date & Leave Day Navigator */}
                {activeEvent.isMultiDay && activeDates.length > 1 && (
                  <div className="training-date-navigator-card">
                    <div className="training-date-nav-header">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '1.1rem' }}>🗓️</span>
                        <span style={{ fontWeight: 800, fontSize: '0.88rem', color: '#0b1d37' }}>
                          Training Schedule ({activeDates.length} Days)
                        </span>
                        <span className="conducted-count-pill">
                          ✅ {activeConductedDates.length} Conducted Days
                        </span>
                        {activeLeaveDates.length > 0 && (
                          <span className="leave-count-pill">
                            🏖️ {activeLeaveDates.length} Leave / Off Days
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <button
                          type="button"
                          className={`view-mode-pill ${attendanceViewMode === 'day' ? 'active' : ''}`}
                          onClick={() => setAttendanceViewMode('day')}
                        >
                          📅 Date-wise View
                        </button>
                        <button
                          type="button"
                          className={`view-mode-pill ${attendanceViewMode === 'matrix' ? 'active' : ''}`}
                          onClick={() => setAttendanceViewMode('matrix')}
                        >
                          📊 All Days Matrix
                        </button>
                      </div>
                    </div>

                    {/* Horizontal Scrollable Day Chips */}
                    <div className="date-chips-scroll-bar">
                      {activeDates.map((dStr, idx) => {
                        const isSelected = selectedAttendanceDate === dStr && attendanceViewMode === 'day';
                        const isLeave = activeLeaveDates.includes(dStr);
                        const isFuture = isDateInFuture(dStr);
                        const isToday = dStr === getTodayDateStr();
                        const dayNum = idx + 1;
                        const formatted = formatDateBadge(dStr);
                        const weekday = formatDayOfWeek(dStr);

                        return (
                          <button
                            key={dStr}
                            type="button"
                            className={`date-nav-chip ${isSelected ? 'selected' : ''} ${isLeave ? 'leave' : isFuture ? 'future' : 'conducted'}`}
                            onClick={() => {
                              setSelectedAttendanceDate(dStr);
                              setAttendanceViewMode('day');
                            }}
                          >
                            <div className="chip-day-label">Day {dayNum}</div>
                            <div className="chip-date-label">{formatted}</div>
                            <div className="chip-weekday-label">{weekday}</div>
                            <div className={`chip-status-tag ${isLeave ? 'leave' : isFuture ? 'future' : isToday ? 'today' : 'conducted'}`}>
                              {isLeave ? '🏖️ Leave' : isFuture ? '🔒 Upcoming' : isToday ? '📌 Today' : 'Session'}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {/* Active Selected Date Action Bar */}
                    {attendanceViewMode === 'day' && (
                      <div className={`active-date-action-bar ${isCurrentDateFuture ? 'is-future' : isCurrentDateLeave ? 'is-leave' : 'is-conducted'}`}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <span style={{ fontSize: '1.25rem' }}>{isCurrentDateFuture ? '🔒' : isCurrentDateLeave ? '🏖️' : '🎓'}</span>
                          <div>
                            <div style={{ fontSize: '0.86rem', fontWeight: 800, color: isCurrentDateFuture ? '#334155' : isCurrentDateLeave ? '#92400e' : '#0b1d37' }}>
                              Day {currentDayIndex + 1}: {formatDateBadge(selectedAttendanceDate)} ({formatDayOfWeek(selectedAttendanceDate)}) —{' '}
                              {isCurrentDateLeave ? 'Leave / Holiday (No Training Conducted)' : isCurrentDateFuture ? 'Upcoming / Scheduled Session' : 'Conducted Training Day'}
                            </div>
                            <div style={{ fontSize: '0.74rem', color: isCurrentDateFuture ? '#64748b' : isCurrentDateLeave ? '#b45309' : '#64748b', marginTop: '2px' }}>
                              {isCurrentDateLeave
                                ? 'Training was not held on this day. Students are NOT counted as absent.'
                                : isCurrentDateFuture
                                ? 'Training has not started for this day yet. Attendance marking opens on the scheduled session date.'
                                : 'Student attendance recorded for this session counts towards training completion.'}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={togglingLeave || activeEvent.status === 'Upcoming'}
                          onClick={() => handleToggleLeaveDay(selectedAttendanceDate)}
                          className={`btn btn-sm ${isCurrentDateLeave ? 'btn-primary' : 'btn-outline-amber'}`}
                          style={{
                            fontSize: '0.78rem',
                            fontWeight: 700,
                            padding: '6px 14px',
                            borderRadius: '8px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          {isCurrentDateLeave ? '✅ Mark as Conducted Session' : '🏖️ Mark this Day as Leave / Off Day'}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Roster Controls */}
                <div className="roster-toolbar">
                  <div className="roster-toolbar-left">
                    <div className="search-box" style={{ minWidth: '220px' }}>
                      <HiOutlineSearch />
                      <input
                        type="text"
                        placeholder="Search student or roll no..."
                        value={attendanceSearch}
                        onChange={(e) => setAttendanceSearch(e.target.value)}
                        className="search-input"
                      />
                    </div>

                    <select
                      className="filter-select"
                      value={attendanceDeptFilter}
                      onChange={(e) => setAttendanceDeptFilter(e.target.value)}
                    >
                      <option value="ALL">All Departments</option>
                      {activeEvent.departments?.map((d) => (
                        <option key={d} value={d}>
                          Dept: {d}
                        </option>
                      ))}
                    </select>

                    <select
                      className="filter-select"
                      value={attendanceStatusFilter}
                      onChange={(e) => setAttendanceStatusFilter(e.target.value)}
                    >
                      <option value="all">All Statuses</option>
                      <option value="Present">Present Only</option>
                      <option value="Absent">Absent Only</option>
                      <option value="Registered">Registered Only</option>
                    </select>
                  </div>

                  <div className="roster-toolbar-right">
                    {activeEvent.status !== 'Upcoming' ? (
                      isCurrentDateFuture ? (
                        <span
                          style={{
                            fontSize: '0.76rem',
                            color: '#475569',
                            background: '#f1f5f9',
                            padding: '6px 12px',
                            borderRadius: '6px',
                            border: '1px solid #cbd5e1',
                            fontWeight: 600,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                          }}
                        >
                          🔒 Attendance marking opens on session date ({formatDateBadge(selectedAttendanceDate)})
                        </span>
                      ) : isCurrentDateLeave ? (
                        <span
                          style={{
                            fontSize: '0.76rem',
                            color: '#92400e',
                            background: '#fffbeb',
                            padding: '6px 12px',
                            borderRadius: '6px',
                            border: '1px solid #fde68a',
                            fontWeight: 700,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                          }}
                        >
                          🏖️ Day Marked as Leave (No Session Conducted)
                        </span>
                      ) : (
                        <>
                          <button
                            className="btn btn-sm"
                            style={{ background: '#ecfdf5', color: '#059669', border: '1px solid #a7f3d0' }}
                            onClick={() => handleBulkAttendance('Present')}
                            title={`Mark filtered list as Present for ${formatDateBadge(selectedAttendanceDate)}`}
                          >
                            ✓ Mark All Present {activeEvent.isMultiDay && `(Day ${currentDayIndex + 1})`}
                          </button>
                          <button
                            className="btn btn-sm"
                            style={{ background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca' }}
                            onClick={() => handleBulkAttendance('Absent')}
                            title={`Mark filtered list as Absent for ${formatDateBadge(selectedAttendanceDate)}`}
                          >
                            ✗ Mark All Absent {activeEvent.isMultiDay && `(Day ${currentDayIndex + 1})`}
                          </button>
                        </>
                      )
                    ) : (
                      <span
                        style={{
                          fontSize: '0.76rem',
                          color: '#64748b',
                          background: '#f1f5f9',
                          padding: '6px 12px',
                          borderRadius: '6px',
                          border: '1px solid #e2e8f0',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          fontWeight: 600,
                        }}
                      >
                        🔒 Attendance marking disabled (Upcoming)
                      </span>
                    )}
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => setShowAddStudentForm(!showAddStudentForm)}
                    >
                      <HiOutlineUserAdd /> Add Student
                    </button>
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={handleAutoRegister}
                      title="Pull 50 more students from eligible departments"
                    >
                      <HiOutlineRefresh /> Auto-Fetch
                    </button>
                  </div>
                </div>

                {/* Inline Add Student Form */}
                {showAddStudentForm && (
                  <form
                    onSubmit={handleAddStudentSubmit}
                    style={{
                      background: '#f8fafc',
                      border: '1px dashed #cbd5e1',
                      borderRadius: '12px',
                      padding: '14px 18px',
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr)) 100px',
                      gap: '10px',
                      alignItems: 'end',
                    }}
                  >
                    <div>
                      <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Roll Number</label>
                      <input
                        className="form-input"
                        placeholder="e.g. 22CSE045"
                        required
                        value={newStudent.rollNumber}
                        onChange={(e) => setNewStudent({ ...newStudent, rollNumber: e.target.value })}
                        style={{ padding: '6px 10px', fontSize: '0.85rem' }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Student Name</label>
                      <input
                        className="form-input"
                        placeholder="e.g. Rahul Sharma"
                        required
                        value={newStudent.studentName}
                        onChange={(e) => setNewStudent({ ...newStudent, studentName: e.target.value })}
                        style={{ padding: '6px 10px', fontSize: '0.85rem' }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Department</label>
                      <select
                        className="form-select"
                        value={newStudent.department}
                        onChange={(e) => setNewStudent({ ...newStudent, department: e.target.value })}
                        style={{ padding: '6px 10px', fontSize: '0.85rem' }}
                      >
                        {ALL_DEPARTMENTS.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Batch</label>
                      <select
                        className="form-select"
                        value={newStudent.batch}
                        onChange={(e) => setNewStudent({ ...newStudent, batch: e.target.value })}
                        style={{ padding: '6px 10px', fontSize: '0.85rem' }}
                      >
                        {displayBatches.map((b) => (
                          <option key={b} value={b}>
                            {getBatchLabel(b)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label style={{ fontSize: '0.72rem', fontWeight: 700, color: '#475569' }}>Initial Status</label>
                      <select
                        className="form-select"
                        value={newStudent.status}
                        onChange={(e) => setNewStudent({ ...newStudent, status: e.target.value })}
                        style={{ padding: '6px 10px', fontSize: '0.85rem' }}
                      >
                        <option value="Present">Present</option>
                        <option value="Registered">Registered</option>
                        <option value="Absent">Absent</option>
                      </select>
                    </div>
                    <button type="submit" className="btn btn-primary" style={{ padding: '8px' }}>
                      Add
                    </button>
                  </form>
                )}

                {/* Conditional Roster Display: All Days Matrix OR Date-wise View */}
                {attendanceViewMode === 'matrix' && activeEvent.isMultiDay && activeDates.length > 1 ? (
                  <div className="matrix-scroll-wrap">
                    <table className="matrix-table">
                      <thead>
                        <tr>
                          <th style={{ width: '40px' }}>#</th>
                          <th>Roll Number</th>
                          <th>Student Name</th>
                          <th>Dept</th>
                          <th>Batch</th>
                          {activeDates.map((dStr, idx) => {
                            const isLeave = activeLeaveDates.includes(dStr);
                            return (
                              <th
                                key={dStr}
                                style={{
                                  background: isLeave ? '#fffdf5' : '#f8fafc',
                                  color: isLeave ? '#b45309' : '#334155',
                                  cursor: 'pointer',
                                }}
                                onClick={() => {
                                  setSelectedAttendanceDate(dStr);
                                  setAttendanceViewMode('day');
                                }}
                                title={`Click to view Day ${idx + 1}`}
                              >
                                <div>Day {idx + 1}</div>
                                <div style={{ fontSize: '0.7rem', fontWeight: 600 }}>{formatDateBadge(dStr)}</div>
                                {isLeave && <div style={{ fontSize: '0.62rem', color: '#b45309' }}>🏖️ Leave</div>}
                              </th>
                            );
                          })}
                          <th>Attended</th>
                          <th>Overall %</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRoster.length === 0 ? (
                          <tr>
                            <td colSpan={6 + activeDates.length} style={{ textAlign: 'center', padding: '32px', color: '#64748b' }}>
                              No students match the selected roster filters.
                            </td>
                          </tr>
                        ) : (
                          filteredRoster.map((rec, index) => {
                            const summ = getStudentConductedSummary(rec, activeDates, activeLeaveDates, activeEvent);
                            return (
                              <tr key={rec._id || index}>
                                <td>{index + 1}</td>
                                <td><strong>{rec.rollNumber}</strong></td>
                                <td style={{ textAlign: 'left', fontWeight: 600 }}>{rec.studentName}</td>
                                <td><span className="dept-pill">{rec.department}</span></td>
                                <td style={{ color: '#64748b' }}>{rec.batch}</td>
                                {activeDates.map((dStr) => {
                                  const isLeave = activeLeaveDates.includes(dStr);
                                  const isFuture = isDateInFuture(dStr);
                                  if (isLeave) {
                                    return (
                                      <td key={dStr} style={{ background: '#fffbeb', color: '#b45309', fontSize: '0.72rem' }}>
                                        Leave
                                      </td>
                                    );
                                  }
                                  if (isFuture) {
                                    return (
                                      <td key={dStr} style={{ background: '#f8fafc', color: '#94a3b8', fontSize: '0.72rem' }} title="Session scheduled for a future date">
                                        Upcoming
                                      </td>
                                    );
                                  }
                                  const st = getStudentDayStatus(rec, dStr, activeEvent);
                                  const isPresent = st === 'Present';
                                  const isAbsent = st === 'Absent';
                                  return (
                                    <td
                                      key={dStr}
                                      style={{ cursor: activeEvent.status !== 'Upcoming' ? 'pointer' : 'default' }}
                                      onClick={() => {
                                        if (activeEvent.status !== 'Upcoming') {
                                          setSelectedAttendanceDate(dStr);
                                          handleToggleStudentStatus(rec._id, st);
                                        }
                                      }}
                                      title={`Click to toggle attendance for Day on ${dStr}`}
                                    >
                                      {isPresent ? (
                                        <span style={{ color: '#16a34a', fontWeight: 800 }}>✓ P</span>
                                      ) : isAbsent ? (
                                        <span style={{ color: '#dc2626', fontWeight: 800 }}>✗ A</span>
                                      ) : (
                                        <span style={{ color: '#94a3b8' }}>—</span>
                                      )}
                                    </td>
                                  );
                                })}
                                <td>
                                  <strong>{summ.attended}</strong> / {summ.total}
                                </td>
                                <td>
                                  <span
                                    style={{
                                      fontWeight: 800,
                                      color: summ.pct >= 75 ? '#16a34a' : summ.pct >= 50 ? '#ca8a04' : '#dc2626',
                                    }}
                                  >
                                    {summ.pct}%
                                  </span>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  /* Standard Date-wise Interactive Roster Table */
                  <div className="attendance-table-wrap">
                    <table className="attendance-table">
                      <thead>
                        <tr>
                          <th style={{ width: '40px' }}>#</th>
                          <th>Roll Number</th>
                          <th>Student Name</th>
                          <th>Department</th>
                          <th>Batch</th>
                          <th style={{ minWidth: '180px' }}>
                            {isCurrentDateLeave
                              ? `Session Status (${formatDateBadge(selectedAttendanceDate)})`
                              : activeEvent.status !== 'Upcoming'
                              ? `Day Attendance (${formatDateBadge(selectedAttendanceDate)})`
                              : 'Attendance Status'}
                          </th>
                          {activeEvent.isMultiDay && activeDates.length > 1 && (
                            <th style={{ minWidth: '160px' }}>Conducted Days Attended</th>
                          )}
                          <th>Marked Time</th>
                          <th style={{ textAlign: 'right' }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRoster.length === 0 ? (
                          <tr>
                            <td
                              colSpan={activeEvent.isMultiDay && activeDates.length > 1 ? 9 : 8}
                              style={{ textAlign: 'center', padding: '32px', color: '#64748b' }}
                            >
                              No students match the selected roster filters.
                            </td>
                          </tr>
                        ) : (
                          filteredRoster.map((rec, index) => {
                            const currentDayStatus = getStudentDayStatus(rec, selectedAttendanceDate, activeEvent);
                            const isPresent = currentDayStatus === 'Present';
                            const isAbsent = currentDayStatus === 'Absent';
                            const isRegistered = currentDayStatus === 'Registered';
                            const summ = getStudentConductedSummary(rec, activeDates, activeLeaveDates, activeEvent);

                            return (
                              <tr key={rec._id || index}>
                                <td>{index + 1}</td>
                                <td>
                                  <strong style={{ color: '#0f172a' }}>{rec.rollNumber}</strong>
                                </td>
                                <td>{rec.studentName}</td>
                                <td>
                                  <span className="dept-pill">{rec.department}</span>
                                </td>
                                <td style={{ color: '#64748b', fontSize: '0.8rem' }}>{rec.batch}</td>
                                <td>
                                  {isCurrentDateFuture ? (
                                    <span
                                      style={{
                                        fontSize: '0.75rem',
                                        fontWeight: 600,
                                        padding: '4px 10px',
                                        borderRadius: '14px',
                                        background: '#f1f5f9',
                                        color: '#64748b',
                                        border: '1px solid #e2e8f0',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                      }}
                                      title="Attendance will be recorded on the day of the session or after"
                                    >
                                      None (Upcoming)
                                    </span>
                                  ) : isCurrentDateLeave ? (
                                    <span
                                      style={{
                                        fontSize: '0.74rem',
                                        fontWeight: 700,
                                        padding: '4px 10px',
                                        borderRadius: '14px',
                                        background: '#fffbeb',
                                        color: '#b45309',
                                        border: '1px solid #fef08a',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                      }}
                                    >
                                      🏖️ Leave Day (No Session)
                                    </span>
                                  ) : activeEvent.status !== 'Upcoming' ? (
                                    <button
                                      type="button"
                                      className={`status-toggle-btn ${
                                        isPresent ? 'present' : isAbsent ? 'absent' : 'registered'
                                      }`}
                                      onClick={() => handleToggleStudentStatus(rec._id, currentDayStatus)}
                                      title="Click to toggle Present / Absent"
                                    >
                                      {isPresent && '✓ Present'}
                                      {isAbsent && '✗ Absent'}
                                      {isRegistered && '○ Registered'}
                                    </button>
                                  ) : (
                                    <span
                                      style={{
                                        fontSize: '0.75rem',
                                        fontWeight: 600,
                                        padding: '4px 10px',
                                        borderRadius: '14px',
                                        background: '#f1f5f9',
                                        color: '#64748b',
                                        border: '1px solid #e2e8f0',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                      }}
                                      title="Attendance will be recorded once the event is Ongoing or Completed"
                                    >
                                      None (Upcoming)
                                    </span>
                                  )}
                                </td>

                                {activeEvent.isMultiDay && activeDates.length > 1 && (
                                  <td>
                                    <span
                                      style={{
                                        fontSize: '0.74rem',
                                        fontWeight: 700,
                                        padding: '3px 8px',
                                        borderRadius: '6px',
                                        background: summ.pct >= 75 ? '#ecfdf5' : summ.pct >= 50 ? '#fefce8' : '#fef2f2',
                                        color: summ.pct >= 75 ? '#065f46' : summ.pct >= 50 ? '#854d0e' : '#991b1b',
                                        border: `1px solid ${summ.pct >= 75 ? '#a7f3d0' : summ.pct >= 50 ? '#fef08a' : '#fecaca'}`,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                      }}
                                    >
                                      {summ.attended} / {summ.total} Days ({summ.pct}%)
                                    </span>
                                  </td>
                                )}

                                <td style={{ fontSize: '0.75rem', color: '#64748b' }}>
                                  {activeEvent.status !== 'Upcoming' && !isCurrentDateLeave && rec.markedAt
                                    ? new Date(rec.markedAt).toLocaleTimeString('en-IN')
                                    : '—'}
                                </td>
                                <td style={{ textAlign: 'right' }}>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveStudent(rec._id)}
                                    title="Remove from attendance"
                                    style={{
                                      background: 'none',
                                      border: 'none',
                                      color: '#ef4444',
                                      cursor: 'pointer',
                                      padding: '4px',
                                    }}
                                  >
                                    <HiOutlineTrash />
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Modal Footer */}
              <div className="attendance-modal-footer">
                <span style={{ fontSize: '0.8rem', color: '#64748b' }}>
                  Showing <strong>{filteredRoster.length}</strong> of{' '}
                  <strong>{activeEvent.attendance?.length || 0}</strong> students
                </span>

                <button className="btn btn-secondary" onClick={() => setActiveEvent(null)}>
                  Done / Close
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* ========================================================================= */}
      {/* EVENT & RESOURCE PERSON DETAILS MODAL (Portalled to document.body)        */}
      {/* ========================================================================= */}
      {viewingEvent &&
        createPortal(
          <div className="attendance-overlay" onClick={() => setViewingEvent(null)}>
            <div className="event-detail-modal" onClick={(e) => e.stopPropagation()}>
              {/* Modal Header */}
              <div className="event-detail-header">
                <div className="event-detail-header-left">
                  <div className="event-detail-header-icon">
                    {isTrainingType(viewingEvent.eventType) ? (
                      <HiOutlineAcademicCap />
                    ) : (
                      <HiOutlineCalendar />
                    )}
                  </div>
                  <div className="event-detail-title-wrap">
                    <h2>{viewingEvent.title}</h2>
                    <div className="event-detail-tag-row">
                      <span className="event-type-badge">
                        {viewingEvent.eventType}
                      </span>
                      <span
                        className="status-badge"
                        style={{
                          background:
                            viewingEvent.status === 'Ongoing'
                              ? '#dcfce7'
                              : viewingEvent.status === 'Completed'
                              ? '#dbeafe'
                              : '#fef3c7',
                          color:
                            viewingEvent.status === 'Ongoing'
                              ? '#15803d'
                              : viewingEvent.status === 'Completed'
                              ? '#1e40af'
                              : '#b45309',
                          fontWeight: 700,
                        }}
                      >
                        {viewingEvent.status}
                      </span>
                      {viewingEvent.isMultiDay && (
                        <span
                          style={{
                            background: '#fef3c7',
                            color: '#b45309',
                            fontSize: '0.72rem',
                            padding: '3px 8px',
                            borderRadius: '6px',
                            fontWeight: 700,
                            border: '1px solid #fde68a',
                          }}
                        >
                          🗓️ {viewingEvent.durationDays || 'Multi'}-Day Program
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <button
                    className="sd-close-btn"
                    onClick={() => setViewingEvent(null)}
                    title="Close Details"
                    style={{ color: '#ffffff', background: 'rgba(255,255,255,0.15)' }}
                  >
                    <HiOutlineX />
                  </button>
                </div>
              </div>

              {/* Modal Body */}
              <div className="event-detail-body">
                {/* 4-Stat Quick Summary Grid */}
                <div className="detail-stat-grid">
                  <div className="detail-stat-card">
                    <span className="detail-stat-label">
                      <HiOutlineCalendar /> Date & Duration
                    </span>
                    <span className="detail-stat-val">
                      {viewingEvent.isMultiDay && viewingEvent.endDate
                        ? `${new Date(viewingEvent.eventDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – ${new Date(viewingEvent.endDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`
                        : viewingEvent.eventDate
                        ? new Date(viewingEvent.eventDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
                        : '-'}
                    </span>
                    <span className="detail-stat-sub">
                      {viewingEvent.isMultiDay
                        ? `${viewingEvent.durationDays || 'Multi'} Days Program`
                        : 'Single Day Session'}
                    </span>
                  </div>

                  <div className="detail-stat-card">
                    <span className="detail-stat-label">
                      <HiOutlineClock /> Timing & Schedule
                    </span>
                    <span className="detail-stat-val">
                      {viewingEvent.startTime || '10:00 AM'}
                      {viewingEvent.endTime ? ` – ${viewingEvent.endTime}` : ''}
                    </span>
                    <span className="detail-stat-sub">
                      {viewingEvent.dailyTimingNote || 'Regular Session Schedule'}
                    </span>
                  </div>

                  <div className="detail-stat-card">
                    <span className="detail-stat-label">
                      <HiOutlineLocationMarker /> Venue / Hall
                    </span>
                    <span className="detail-stat-val" style={{ fontSize: '0.88rem' }}>
                      {viewingEvent.venue}
                    </span>
                    <span className="detail-stat-sub">Campus Facility</span>
                  </div>

                  <div className="detail-stat-card">
                    <span className="detail-stat-label">
                      <HiOutlineUserGroup /> Enrolled Students
                    </span>
                    <span className="detail-stat-val">
                      {viewingEvent.attendance?.length || 0} Students
                    </span>
                    <span className="detail-stat-sub">
                      {viewingEvent.status === 'Upcoming'
                        ? 'Attendance opens on session date'
                        : `${viewingEvent.attendancePercentage || 0}% Overall Attendance`}
                    </span>
                  </div>
                </div>

                {/* Resource Person / Speaker Spotlight */}
                <div className="detail-speaker-card highlight">
                  <div className="detail-speaker-top">
                    <div className="detail-speaker-avatar">
                      {viewingEvent.chiefGuest
                        ? viewingEvent.chiefGuest
                            .split(' ')
                            .map((n) => n[0])
                            .join('')
                            .slice(0, 2)
                            .toUpperCase()
                        : 'RP'}
                    </div>

                    <div className="detail-speaker-info">
                      <div className="detail-speaker-role">
                        {isTrainingType(viewingEvent.eventType)
                          ? '⭐ Resource Person / Corporate Trainer'
                          : '⭐ Chief Guest / Keynote Speaker'}
                      </div>
                      <h3 className="detail-speaker-name">{viewingEvent.chiefGuest}</h3>
                      <div className="detail-speaker-desc">
                        {viewingEvent.chiefGuestDesignation || 'Invited Industry Expert'}
                        {viewingEvent.chiefGuestCompany ? (
                          <strong> • {viewingEvent.chiefGuestCompany}</strong>
                        ) : null}
                      </div>

                      {/* Contacts Row */}
                      {(viewingEvent.chiefGuestEmail || viewingEvent.chiefGuestPhone || viewingEvent.chiefGuestLinkedin) && (
                        <div className="detail-speaker-contacts">
                          {viewingEvent.chiefGuestEmail && (
                            <a
                              href={`mailto:${viewingEvent.chiefGuestEmail}`}
                              className="contact-pill-link"
                              title="Send email"
                            >
                              <HiOutlineMail /> {viewingEvent.chiefGuestEmail}
                            </a>
                          )}
                          {viewingEvent.chiefGuestPhone && (
                            <a
                              href={`tel:${viewingEvent.chiefGuestPhone}`}
                              className="contact-pill-link"
                              title="Call / Phone"
                            >
                              <HiOutlinePhone /> {viewingEvent.chiefGuestPhone}
                            </a>
                          )}
                          {viewingEvent.chiefGuestLinkedin && (
                            <a
                              href={viewingEvent.chiefGuestLinkedin}
                              target="_blank"
                              rel="noreferrer"
                              className="contact-pill-link"
                              style={{ background: '#f0fdf4', color: '#15803d', borderColor: '#bbf7d0' }}
                            >
                              <HiOutlineExternalLink /> LinkedIn Profile
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Speaker Bio */}
                  {viewingEvent.chiefGuestBio && (
                    <div className="speaker-bio-box">
                      <strong style={{ display: 'block', marginBottom: '4px', color: '#b45309', fontSize: '0.74rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        Trainer / Speaker Profile & Credentials
                      </strong>
                      <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{viewingEvent.chiefGuestBio}</p>
                    </div>
                  )}
                </div>

                {/* Agenda & Pre-requisites */}
                <div className="detail-block-split">
                  <div className="detail-block">
                    <div className="detail-block-title">
                      <HiOutlineDocumentText style={{ color: '#2563eb' }} /> Detailed Agenda & Topics Covered
                    </div>
                    <div className="detail-block-content">
                      {viewingEvent.description ? (
                        viewingEvent.description
                      ) : (
                        <span style={{ color: '#94a3b8', fontStyle: 'italic' }}>
                          No specific agenda outline provided for this session.
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="detail-block">
                    <div className="detail-block-title">
                      <HiOutlineSparkles style={{ color: '#d97706' }} /> Pre-requisites & Requirements
                    </div>
                    <div className="detail-block-content">
                      {viewingEvent.prerequisites ? (
                        viewingEvent.prerequisites
                      ) : (
                        <span style={{ color: '#94a3b8', fontStyle: 'italic' }}>
                          Standard classroom requirements. No special software/tools mandated.
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Multi-Day Schedule Breakdown (if multi-day) */}
                {viewingEvent.isMultiDay && (
                  <div className="detail-block">
                    <div className="detail-block-title">
                      <HiOutlineClock style={{ color: '#059669' }} /> Multi-Day Program Schedule Breakdown
                    </div>
                    <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
                      <span className="metric-chip" style={{ background: '#f0fdf4', color: '#166534', border: '1px solid #bbf7d0' }}>
                        Duration: <strong>{viewingEvent.durationDays || 'Multi'} Days</strong>
                      </span>
                      <span className="metric-chip" style={{ background: '#eff6ff', color: '#1e40af', border: '1px solid #bfdbfe' }}>
                        Conducted Sessions:{' '}
                        <strong>
                          {Math.max(
                            0,
                            (viewingEvent.durationDays || 1) - (viewingEvent.leaveDates?.length || 0)
                          )}{' '}
                          Days
                        </strong>
                      </span>
                      <span className="metric-chip" style={{ background: '#fef3c7', color: '#b45309', border: '1px solid #fde68a' }}>
                        Scheduled Leaves / Off-Days:{' '}
                        <strong>{viewingEvent.leaveDates?.length || 0} Days</strong>
                      </span>
                    </div>

                    {viewingEvent.leaveDates && viewingEvent.leaveDates.length > 0 && (
                      <div style={{ marginTop: '10px', fontSize: '0.8rem', color: '#64748b' }}>
                        <strong>Declared Off / Leave Dates:</strong>{' '}
                        {viewingEvent.leaveDates
                          .map((d) => formatDateBadge(d))
                          .join(', ')}
                      </div>
                    )}
                  </div>
                )}

                {/* Eligibility & Departments */}
                <div className="detail-block">
                  <div className="detail-block-title">
                    <HiOutlineOfficeBuilding style={{ color: '#475569' }} /> Eligible Departments & Batches
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div>
                      <span style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                        Departments:
                      </span>
                      <div className="detail-chip-group">
                        {viewingEvent.departments && viewingEvent.departments.length > 0 ? (
                          viewingEvent.departments.map((dept) => (
                            <span key={dept} className="dept-badge-pill">
                              {dept}
                            </span>
                          ))
                        ) : (
                          <span style={{ fontSize: '0.8rem', color: '#64748b' }}>All Departments</span>
                        )}
                      </div>
                    </div>

                    <div>
                      <span style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                        Batches:
                      </span>
                      <div className="detail-chip-group">
                        {viewingEvent.eligibleBatches && viewingEvent.eligibleBatches.length > 0 ? (
                          viewingEvent.eligibleBatches.map((b) => (
                            <span key={b} className="batch-badge-pill">
                              {getBatchLabel(b)}
                            </span>
                          ))
                        ) : (
                          <span style={{ fontSize: '0.8rem', color: '#64748b' }}>All Batches</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Modal Footer */}
              <div className="event-detail-footer">
                <div style={{ fontSize: '0.78rem', color: '#64748b' }}>
                  Organized by: <strong>{viewingEvent.createdBy || 'Super Admin'}</strong>
                </div>

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      const evtToEdit = viewingEvent;
                      setViewingEvent(null);
                      handleOpenEditModal(evtToEdit);
                    }}
                  >
                    <HiOutlinePencilAlt /> Edit Event
                  </button>
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      const evtToAttend = viewingEvent;
                      setViewingEvent(null);
                      handleOpenAttendance(evtToAttend);
                    }}
                    style={{ gap: '6px' }}
                  >
                    <HiOutlineUserGroup />{' '}
                    {viewingEvent.status === 'Upcoming' ? 'View Student Roster' : 'Open Attendance Roster'}
                  </button>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => setViewingEvent(null)}
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Delete Confirmation */}
      {deleteEventId && (
        <ConfirmModal
          title="Delete Event"
          message="Are you sure you want to delete this event and its full attendance roster? This action cannot be undone."
          onConfirm={handleConfirmDelete}
          onCancel={() => setDeleteEventId(null)}
        />
      )}
    </div>
  );
};

export default EventsPage;
