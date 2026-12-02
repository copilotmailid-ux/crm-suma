/**
 * Dynamic Placement Event Status & Date Utilities (Server-side)
 *
 * Rules:
 * - 'Cancelled': Preserved if explicitly cancelled by user/admin
 * - 'Completed': If the event end date and end time have passed
 * - 'Ongoing': If current date and time fall within the event start and end window
 * - 'Upcoming': If the event start date and time are in the future
 */

function extractYMD(val) {
  if (!val) return null;
  if (typeof val === 'string') {
    const match = val.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
      return {
        year: parseInt(match[1], 10),
        month: parseInt(match[2], 10) - 1,
        day: parseInt(match[3], 10),
      };
    }
  }
  const d = new Date(val);
  if (isNaN(d.getTime())) return null;
  return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() };
}

function parseEventDateTime(dateVal, timeStr, isEnd = false) {
  const ymd = extractYMD(dateVal);
  if (!ymd) return null;

  let hours = isEnd ? 23 : 0;
  let minutes = isEnd ? 59 : 0;
  let seconds = isEnd ? 59 : 0;

  if (timeStr && typeof timeStr === 'string') {
    const match = timeStr.match(/(\d{1,2}):(\d{2})(?:\s*(AM|PM))?/i);
    if (match) {
      let h = parseInt(match[1], 10);
      const m = parseInt(match[2], 10);
      const ampm = match[3] ? match[3].toUpperCase() : null;
      if (ampm === 'PM' && h < 12) h += 12;
      if (ampm === 'AM' && h === 12) h = 0;
      hours = h;
      minutes = m;
      seconds = 0;
    }
  }

  return new Date(ymd.year, ymd.month, ymd.day, hours, minutes, seconds);
}

/**
 * Computes event status dynamically based on current date & time
 *
 * @param {object} event Event object with eventDate, endDate, isMultiDay, startTime, endTime, status
 * @param {Date} [now=new Date()] Current reference date
 * @returns {'Upcoming' | 'Ongoing' | 'Completed' | 'Cancelled'}
 */
function computeEventStatus(event, now = new Date()) {
  if (!event) return 'Upcoming';
  if (event.status === 'Cancelled') return 'Cancelled';

  const startDate = parseEventDateTime(event.eventDate, event.startTime, false);
  const endBaseDate = (event.isMultiDay && event.endDate) ? event.endDate : event.eventDate;
  const endDate = parseEventDateTime(endBaseDate, event.endTime, true);

  if (!startDate || !endDate) return event.status || 'Upcoming';

  if (now > endDate) {
    return 'Completed';
  } else if (now >= startDate && now <= endDate) {
    return 'Ongoing';
  } else {
    return 'Upcoming';
  }
}

module.exports = {
  extractYMD,
  parseEventDateTime,
  computeEventStatus,
};

