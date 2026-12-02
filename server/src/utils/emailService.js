const nodemailer = require('nodemailer');
const Dpc = require('../models/Dpc');
const Student = require('../models/Student');

let cachedTransporter = null;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Checks whether any real outbound email transport (EmailJS, Gmail, or Custom SMTP) is configured.
 */
function isEmailConfigured() {
  const rawGmailPass = process.env.GMAIL_PASS || process.env.GMAIL_APP_PASSWORD;
  const gmailPass = rawGmailPass ? rawGmailPass.replace(/\s+/g, '') : '';
  return Boolean(
    (process.env.EMAILJS_SERVICE_ID &&
      process.env.EMAILJS_TEMPLATE_ID &&
      (process.env.EMAILJS_PUBLIC_KEY || process.env.EMAILJS_USER_ID)) ||
    (process.env.GMAIL_USER && gmailPass) ||
    (process.env.SMTP_HOST && process.env.SMTP_USER)
  );
}

/**
 * Initializes and caches a pooled nodemailer transporter
 */
async function getTransporter() {
  if (cachedTransporter) return cachedTransporter;

  // Option 1: Custom SMTP configuration via environment variables
  if (process.env.SMTP_HOST && process.env.SMTP_USER) {
    const port = Number(process.env.SMTP_PORT) || 587;
    cachedTransporter = nodemailer.createTransport({
      pool: true,
      maxConnections: 5,
      maxMessages: 100,
      host: process.env.SMTP_HOST,
      port: port,
      secure: port === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
      connectionTimeout: 8000,
      greetingTimeout: 5001,
      socketTimeout: 10000,
    });
    console.log('[EmailService] Using configured SMTP server:', process.env.SMTP_HOST);
    return cachedTransporter;
  }

  // Option 2: Gmail service (using Gmail address + 16-char App Password)
  const rawGmailPass = process.env.GMAIL_PASS || process.env.GMAIL_APP_PASSWORD;
  const gmailPass = rawGmailPass ? rawGmailPass.replace(/\s+/g, '') : '';
  if (process.env.GMAIL_USER && gmailPass) {
    cachedTransporter = nodemailer.createTransport({
      pool: true,
      maxConnections: 5,
      maxMessages: 100,
      host: 'smtp.gmail.com',
      port: 465,
      secure: true, // SSL port 465 avoids ISP blocks on port 587
      auth: {
        user: process.env.GMAIL_USER.trim(),
        pass: gmailPass,
      },
      connectionTimeout: 10000,
      greetingTimeout: 8000,
      socketTimeout: 15001,
    });
    console.log('[EmailService] Using Gmail SSL transport for:', process.env.GMAIL_USER);
    return cachedTransporter;
  }

  // Option 3: Immediate safe simulated transporter when unconfigured
  // IMPORTANT: Do NOT attempt connecting to remote ethereal servers on port 587,
  // which causes TCP timeouts, connection refused, and 502 Bad Gateway.
  cachedTransporter = {
    sendMail: async (mailOptions) => {
      console.log(`[EmailService - Unconfigured] Real SMTP not set. Target: ${mailOptions.to} | Subject: ${mailOptions.subject}`);
      return {
        messageId: 'simulated-' + Date.now(),
        simulated: true,
        notConfigured: true,
      };
    },
  };
  return cachedTransporter;
}

/**
 * Format date for email display
 */
function formatEmailDate(dateStr) {
  if (!dateStr) return 'To be announced shortly';
  try {
    const d = new Date(dateStr);
    return d.toLocaleString('en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return String(dateStr);
  }
}

/**
 * Build HTML template for round shortlist / invitation
 */
function buildRoundShortlistHtml({
  student,
  drive,
  roundName,
  roundNumber,
  scheduledDate,
  venue,
  instructions,
  customMessage,
}) {
  const formattedDate = formatEmailDate(scheduledDate);
  const collegeName = process.env.COLLEGE_NAME || 'NSCET - Nadar Saraswathi College of Engineering & Technology';

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Shortlisted for ${roundName}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; margin: 0; padding: 24px; color: #1e293b; }
    .card { max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.08); border: 1px solid #e2e8f0; }
    .header { background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%); color: #ffffff; padding: 28px 24px; text-align: center; }
    .header h1 { margin: 0 0 6px 0; font-size: 22px; font-weight: 800; color: #38bdf8; }
    .header p { margin: 0; font-size: 13px; opacity: 0.85; color: #cbd5e1; }
    .content { padding: 30px 28px; }
    .badge-congrats { display: inline-block; background: #dcfce7; color: #15803d; border: 1px solid #86efac; padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 700; margin-bottom: 16px; text-transform: uppercase; letter-spacing: 0.5px; }
    .greeting { font-size: 18px; font-weight: 700; color: #0f172a; margin: 0 0 12px 0; }
    .message { font-size: 14px; line-height: 1.6; color: #475569; margin-bottom: 24px; }
    .details-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; margin-bottom: 24px; }
    .detail-row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px dashed #cbd5e1; font-size: 13px; }
    .detail-row:last-child { border-bottom: none; }
    .detail-label { color: #64748b; font-weight: 600; }
    .detail-value { color: #0f172a; font-weight: 700; text-align: right; }
    .instructions-box { background: #fffbeb; border: 1px solid #fef3c7; border-left: 4px solid #f59e0b; border-radius: 6px; padding: 14px 18px; margin-bottom: 24px; font-size: 13px; color: #92400e; }
    .instructions-box strong { display: block; margin-bottom: 4px; font-size: 13px; }
    .footer { background: #f8fafc; padding: 20px 24px; text-align: center; border-top: 1px solid #e2e8f0; font-size: 12px; color: #94a3b8; }
    .cta-btn { display: inline-block; background: #2563eb; color: #ffffff !important; padding: 12px 24px; border-radius: 8px; font-weight: 700; text-decoration: none; font-size: 14px; margin-top: 6px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <h1>${collegeName}</h1>
      <p>Department of Training & Placement • Recruitment Cell</p>
    </div>
    <div class="content">
      <div class="badge-congrats">🎉 Congratulations! Shortlisted for ${roundName}</div>
      <h2 class="greeting">Dear ${student.name} (${student.rollNumber}),</h2>
      <p class="message">
        We are thrilled to inform you that based on your performance, you have been shortlisted for 
        <strong>${roundName}</strong> with <strong>${drive.companyName}</strong> for the role of <strong>${drive.role}</strong>.
      </p>

      ${customMessage ? `<p style="font-size: 14px; line-height: 1.6; color: #1e293b; background: #eff6ff; padding: 12px 16px; border-radius: 8px; border: 1px solid #bfdbfe;">${customMessage.replace(/\n/g, '<br/>')}</p>` : ''}

      <div class="details-box">
        <div class="detail-row">
          <span class="detail-label">🏢 Company:</span>
          <span class="detail-value">${drive.companyName}</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">💼 Role / Designation:</span>
          <span class="detail-value">${drive.role}</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">💰 CTC Package:</span>
          <span class="detail-value">₹${drive.package} LPA</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">🎯 Assessment Stage:</span>
          <span class="detail-value" style="color: #2563eb;">${roundName}</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">📅 Date & Time:</span>
          <span class="detail-value" style="color: #059669;">${formattedDate}</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">📍 Venue / Mode:</span>
          <span class="detail-value">${venue || 'College Lab / Online Link'}</span>
        </div>
      </div>

      ${instructions ? `
      <div class="instructions-box">
        <strong>⚠️ Important Instructions for Candidates:</strong>
        <div>${instructions.replace(/\n/g, '<br/>')}</div>
      </div>
      ` : `
      <div class="instructions-box">
        <strong>⚠️ General Instructions:</strong>
        Please report 15 minutes before the scheduled time with your College ID card, formal attire, and 2 updated printed resumes.
      </div>
      `}

      <p style="font-size: 13px; color: #64748b; line-height: 1.5;">
        Wishing you the very best for the upcoming round. Give it your best shot!
      </p>

      <p style="margin-top: 24px; font-size: 13px; color: #334155; line-height: 1.4;">
        Warm regards,<br/>
        <strong>Placement & Training Cell</strong><br/>
        ${collegeName}
      </p>
    </div>
    <div class="footer">
      This is an automated notification from the Campus Placement Management System.<br/>
      For queries, reach out to your departmental placement coordinator.
    </div>
  </div>
</body>
</html>
  `;
}

/**
 * Build HTML template for Final Offer / Selection
 */
function buildFinalSelectionHtml({
  student,
  drive,
  role,
  package: pkg,
  customMessage,
}) {
  const collegeName = process.env.COLLEGE_NAME || 'NSCET - Nadar Saraswathi College of Engineering & Technology';

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Congratulations! Placement Offer</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; margin: 0; padding: 24px; color: #1e293b; }
    .card { max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 15px 35px rgba(0,0,0,0.12); border: 1px solid #e2e8f0; }
    .header { background: linear-gradient(135deg, #065f46 0%, #047857 100%); color: #ffffff; padding: 32px 24px; text-align: center; }
    .header h1 { margin: 0 0 6px 0; font-size: 24px; font-weight: 800; color: #fef08a; letter-spacing: 0.5px; }
    .header p { margin: 0; font-size: 13px; opacity: 0.9; color: #d1fae5; }
    .content { padding: 30px 28px; }
    .banner { background: #f0fdf4; border: 2px dashed #86efac; border-radius: 12px; padding: 20px; text-align: center; margin-bottom: 24px; }
    .banner-title { font-size: 18px; font-weight: 800; color: #15803d; margin-bottom: 6px; }
    .banner-sub { font-size: 14px; color: #166534; }
    .greeting { font-size: 18px; font-weight: 700; color: #0f172a; margin: 0 0 12px 0; }
    .message { font-size: 14px; line-height: 1.6; color: #475569; margin-bottom: 24px; }
    .details-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; margin-bottom: 24px; }
    .detail-row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px dashed #cbd5e1; font-size: 13px; }
    .detail-row:last-child { border-bottom: none; }
    .detail-label { color: #64748b; font-weight: 600; }
    .detail-value { color: #0f172a; font-weight: 700; text-align: right; }
    .footer { background: #f8fafc; padding: 20px 24px; text-align: center; border-top: 1px solid #e2e8f0; font-size: 12px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <h1>🏆 YOU ARE PLACED!</h1>
      <p>${collegeName} • Placement & Training Cell</p>
    </div>
    <div class="content">
      <div class="banner">
        <div class="banner-title">🌟 Congratulations, ${student.name}! 🌟</div>
        <div class="banner-sub">You have successfully secured an offer from <strong>${drive.companyName}</strong></div>
      </div>

      <h2 class="greeting">Dear ${student.name} (${student.rollNumber}),</h2>
      <p class="message">
        On behalf of the Management, Principal, Faculty, and Placement Cell, we extend our heartiest congratulations to you!
        Your dedicated preparation and stellar performance throughout the recruitment rounds have paid off.
      </p>

      ${customMessage ? `<p style="font-size: 14px; line-height: 1.6; color: #1e293b; background: #eff6ff; padding: 12px 16px; border-radius: 8px; border: 1px solid #bfdbfe;">${customMessage.replace(/\n/g, '<br/>')}</p>` : ''}

      <div class="details-box">
        <div class="detail-row">
          <span class="detail-label">🏢 Selected Company:</span>
          <span class="detail-value" style="font-size: 15px; color: #0f172a;">${drive.companyName}</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">💼 Offered Role:</span>
          <span class="detail-value">${role || drive.role}</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">💰 Offered Package:</span>
          <span class="detail-value" style="color: #059669; font-size: 16px;">₹${pkg || drive.package} LPA</span>
        </div>
        <div class="detail-row">
          <span class="detail-label">🎓 Department:</span>
          <span class="detail-value">${student.department} (${student.batch})</span>
        </div>
      </div>

      <div style="background: #f0fdf4; border-left: 4px solid #10b981; padding: 14px 18px; border-radius: 6px; font-size: 13px; color: #065f46; margin-bottom: 24px;">
        <strong>🎉 Next Steps:</strong>
        Your placement record has been officially updated in the College CRM. The HR team from ${drive.companyName} will coordinate regarding the formal Letter of Intent (LOI) / Offer Letter.
      </div>

      <p style="margin-top: 24px; font-size: 13px; color: #334155; line-height: 1.4;">
        We are exceedingly proud of your milestone achievement!<br/><br/>
        Warm regards,<br/>
        <strong>Placement & Training Cell</strong><br/>
        ${collegeName}
      </p>
    </div>
    <div class="footer">
      Official Placement Offer Notification • ${collegeName}
    </div>
  </div>
</body>
</html>
  `;
}

/**
 * Send email via EmailJS REST API (HTTPS port 443 - zero SMTP port blocking)
 */
async function sendViaEmailJS({
  toEmail,
  toName,
  subject,
  message,
  templateParams = {},
  templateIdOverride = null,
}) {
  const serviceId = process.env.EMAILJS_SERVICE_ID;
  const templateId = templateIdOverride || process.env.EMAILJS_TEMPLATE_ID;
  const publicKey = process.env.EMAILJS_PUBLIC_KEY || process.env.EMAILJS_USER_ID;
  const privateKey = process.env.EMAILJS_PRIVATE_KEY;

  if (!serviceId || !templateId || !publicKey) {
    return {
      success: false,
      notConfigured: true,
      error: 'EmailJS credentials not configured in server/.env (EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, EMAILJS_PUBLIC_KEY)',
    };
  }

  const payload = {
    service_id: serviceId.trim(),
    template_id: templateId.trim(),
    user_id: publicKey.trim(),
    template_params: {
      to_email: toEmail,
      email: toEmail,
      to_name: toName || toEmail,
      name: toName || toEmail,
      subject: subject,
      title: subject,
      reply_to: process.env.GMAIL_USER || 'dev2111moi@gmail.com',
      message: message,
      ...templateParams,
    },
  };

  if (privateKey && privateKey.trim()) {
    payload.accessToken = privateKey.trim();
  }

  try {
    const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const resText = await res.text();
    if (res.ok) {
      console.log(`[EmailJS] Email dispatched successfully to ${toEmail}`);
      return {
        success: true,
        service: 'EmailJS',
        recipient: toEmail,
      };
    } else {
      console.error(`[EmailJS] HTTP error ${res.status}:`, resText);
      const friendlyError = resText.includes('non-browser')
        ? 'EmailJS API access from non-browser environments is disabled. Please enable "Allow EmailJS API for non-browser applications" at https://dashboard.emailjs.com/admin/account/security'
        : (resText || `HTTP ${res.status}`);
      return {
        success: false,
        error: friendlyError,
        recipient: toEmail,
      };
    }
  } catch (err) {
    console.error(`[EmailJS] Fetch failure:`, err.message);
    return {
      success: false,
      error: err.message,
      recipient: toEmail,
    };
  }
}

/**
 * Send round shortlist email to a single candidate
 */
async function sendRoundShortlistEmail({
  student,
  drive,
  roundName,
  roundNumber,
  scheduledDate,
  venue,
  instructions,
  customSubject,
  customMessage,
}) {
  const subject =
    customSubject ||
    `Congratulations! Shortlisted for ${roundName} - ${drive.companyName} Recruitment`;

  let emailJsError = null;
  // 1. If EmailJS is configured, use it first (HTTPS port 443 bypasses local network SMTP blocks)
  if (process.env.EMAILJS_SERVICE_ID && (process.env.EMAILJS_PUBLIC_KEY || process.env.EMAILJS_USER_ID)) {
    const emailJsRes = await sendViaEmailJS({
      toEmail: student.email,
      toName: student.name,
      subject,
      message: `You have been shortlisted for ${roundName} at ${drive.companyName}. Date: ${formatEmailDate(scheduledDate)}, Venue: ${venue || 'Campus'}, Instructions: ${instructions || 'None'}.`,
      templateParams: {
        badge_text: `🎉 Shortlist Announcement for ${student.name}`,
        intro_message: `The NSCET Placement & Training Cell is pleased to notify you that you have cleared the screening stage and are officially shortlisted for the next round with ${drive.companyName}.`,
        meta_label_1: 'Roll No',
        meta_value_1: student.rollNumber || '-',
        meta_label_2: 'Department',
        meta_value_2: student.department || '-',
        meta_label_3: 'Status',
        meta_value_3: 'Shortlisted',
        stage_heading: 'SCHEDULED INTERVIEW STAGE',
        date_label: 'SCHEDULED DATE & TIME',
        venue_label: 'VENUE / INTERVIEW MODE',
        instructions_heading: 'Instructions from NSCET Placement Office',
        company_name: drive.companyName,
        round_name: roundName,
        round_number: roundNumber,
        scheduled_date: formatEmailDate(scheduledDate),
        venue: venue || 'Campus / Online',
        instructions: instructions || 'Please report on time with formal attire and college ID.',
        custom_message: customMessage || '',
        student_roll: student.rollNumber || '',
        student_dept: student.department || '',
      },
    });

    if (emailJsRes.success) {
      return emailJsRes;
    }
    emailJsError = emailJsRes.error;
    console.warn('[EmailService] EmailJS send attempt failed, trying fallback:', emailJsRes.error);
  }

  try {
    const transporter = await getTransporter();
    const fromAddress = process.env.EMAIL_FROM || '"Placement Cell" <placements@skcet.ac.in>';
    const subject =
      customSubject ||
      `Congratulations! Shortlisted for ${roundName} - ${drive.companyName} Recruitment`;

    const html = buildRoundShortlistHtml({
      student,
      drive,
      roundName,
      roundNumber,
      scheduledDate,
      venue,
      instructions,
      customMessage,
    });

    const info = await transporter.sendMail({
      from: fromAddress,
      to: student.email,
      subject,
      html,
    });

    if (info.notConfigured || info.simulated) {
      return {
        success: false,
        notConfigured: true,
        recipient: student.email,
        error: emailJsError || 'Email credentials not fully configured',
        message: emailJsError || 'Email credentials not configured in server/.env',
      };
    }

    return {
      success: true,
      messageId: info.messageId,
      recipient: student.email,
    };
  } catch (error) {
    const isNetworkBlocked = error.code === 'ECONNREFUSED' || error.code === 'ETIMEDOUT' || (error.message && error.message.includes('ECONNREFUSED'));
    console.warn(`[EmailService] SMTP dispatch note for ${student.email}:`, error.message);
    const failureMsg = emailJsError || (isNetworkBlocked
      ? 'Local network blocks SMTP port 465/587. Please enable "Allow EmailJS API for non-browser applications" at https://dashboard.emailjs.com/admin/account/security'
      : error.message);
    return {
      success: false,
      networkBlocked: isNetworkBlocked,
      recipient: student.email,
      error: failureMsg,
      message: failureMsg,
    };
  }
}

/**
 * Send final placement offer congratulations email
 */
async function sendFinalSelectionEmail({
  student,
  drive,
  role,
  package: pkg,
  customSubject,
  customMessage,
}) {
  const subject =
    customSubject ||
    `🎉 Congratulations! You have been selected at ${drive.companyName} (₹${pkg || drive.package} LPA)`;

  let emailJsError = null;
  // 1. If EmailJS is configured, use it first (HTTPS port 443 bypasses local network SMTP blocks)
  if (process.env.EMAILJS_SERVICE_ID && (process.env.EMAILJS_PUBLIC_KEY || process.env.EMAILJS_USER_ID)) {
    const emailJsRes = await sendViaEmailJS({
      toEmail: student.email,
      toName: student.name,
      subject,
      message: `Congratulations! You have been selected at ${drive.companyName} as ${role || drive.role} with a package of ₹${pkg || drive.package} LPA!`,
      templateParams: {
        badge_text: `🏆 Placement Offer for ${student.name}`,
        intro_message: `Congratulations! You have been selected at ${drive.companyName} for the role of ${role || drive.role} with an annual package of ₹${pkg || drive.package} LPA.`,
        meta_label_1: 'Roll No',
        meta_value_1: student.rollNumber || '-',
        meta_label_2: 'Department',
        meta_value_2: student.department || '-',
        meta_label_3: 'Status',
        meta_value_3: 'Placed / Selected',
        stage_heading: 'FINAL PLACEMENT OFFER',
        date_label: 'PLACEMENT MILESTONE',
        venue_label: 'OFFER DETAILS',
        instructions_heading: 'Next Steps from NSCET Placement Office',
        company_name: drive.companyName,
        round_name: `${role || drive.role} • ₹${pkg || drive.package} LPA`,
        role: role || drive.role,
        package: pkg || drive.package,
        scheduled_date: 'Final Offer Confirmed',
        venue: 'Campus Placement Office',
        instructions: 'Please report to the placement office with required original documents.',
        custom_message: customMessage || '',
        student_roll: student.rollNumber || '',
        student_dept: student.department || '',
      },
    });

    if (emailJsRes.success) {
      return emailJsRes;
    }
    emailJsError = emailJsRes.error;
    console.warn('[EmailService] EmailJS send attempt failed, trying fallback:', emailJsRes.error);
  }

  try {
    const transporter = await getTransporter();
    const fromAddress = process.env.EMAIL_FROM || (process.env.GMAIL_USER ? `"Placement Cell" <${process.env.GMAIL_USER}>` : '"Placement Cell" <placements@skcet.ac.in>');

    const html = buildFinalSelectionHtml({
      student,
      drive,
      role,
      package: pkg,
      customMessage,
    });

    const info = await transporter.sendMail({
      from: fromAddress,
      to: student.email,
      subject,
      html,
    });

    if (info.notConfigured || info.simulated) {
      return {
        success: false,
        notConfigured: true,
        recipient: student.email,
        error: emailJsError || 'Email credentials not fully configured',
        message: emailJsError || 'Offer notification not delivered: Email credentials not configured.',
      };
    }

    return {
      success: true,
      messageId: info.messageId,
      recipient: student.email,
    };
  } catch (error) {
    const isNetworkBlocked = error.code === 'ECONNREFUSED' || error.code === 'ETIMEDOUT' || (error.message && error.message.includes('ECONNREFUSED'));
    console.warn(`[EmailService] SMTP dispatch note for ${student.email}:`, error.message);
    const failureMsg = emailJsError || (isNetworkBlocked
      ? 'Local network blocks SMTP port 465/587. Please enable "Allow EmailJS API for non-browser applications" at https://dashboard.emailjs.com/admin/account/security'
      : error.message);
    return {
      success: false,
      networkBlocked: isNetworkBlocked,
      recipient: student.email,
      error: failureMsg,
      message: failureMsg,
    };
  }
}

/**
 * Reset transporter cache so new environment variables take effect
 */
function resetTransporter() {
  cachedTransporter = null;
  console.log('[EmailService] Transporter cache cleared');
}

/**
 * Send verification test email to verify credentials
 */
async function sendTestEmail(recipientEmail) {
  try {
    // 1. Check EmailJS first
    if (process.env.EMAILJS_SERVICE_ID && (process.env.EMAILJS_PUBLIC_KEY || process.env.EMAILJS_USER_ID)) {
      const emailJsRes = await sendViaEmailJS({
        toEmail: recipientEmail,
        toName: 'Placement Administrator',
        subject: '✅ Placement Portal Email Verification Test (EmailJS Active)',
        message: 'This is a live confirmation email sent via EmailJS HTTPS API (port 443). Real candidate emails are operational!',
      });
      return emailJsRes;
    }

    const hasConfig = Boolean(
      (process.env.GMAIL_USER && (process.env.GMAIL_PASS || process.env.GMAIL_APP_PASSWORD)) ||
      (process.env.SMTP_HOST && process.env.SMTP_USER)
    );
    if (!hasConfig) {
      return {
        success: false,
        error: 'Please enter a valid Gmail address & App Password, or EmailJS credentials.',
      };
    }

    const transporter = await getTransporter();
    const fromAddress = process.env.EMAIL_FROM || (process.env.GMAIL_USER ? `"Placement Cell" <${process.env.GMAIL_USER}>` : '"Placement Cell" <placements@skcet.ac.in>');
    const info = await transporter.sendMail({
      from: fromAddress,
      to: recipientEmail,
      subject: '✅ Placement Portal Email Verification Test',
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 28px; background: #f8fafc; color: #1e293b; border-radius: 12px; border: 1px solid #e2e8f0; max-width: 500px; margin: 0 auto;">
          <h2 style="color: #059669; margin-top: 0; font-size: 20px;">✅ Email Service Active!</h2>
          <p style="font-size: 14px; line-height: 1.6; color: #334155;">
            This is a live confirmation email sent from your Campus Placement Management System.
          </p>
          <div style="background: #ecfdf5; border-left: 4px solid #10b981; padding: 12px 16px; border-radius: 6px; font-size: 13px; color: #065f46; margin: 16px 0;">
            Real emails are now operational! Candidate invitations and placement offers will reach actual student inboxes.
          </div>
          <p style="font-size: 12px; color: #94a3b8; margin: 20px 0 0 0;">
            Sent by Campus Placement Portal
          </p>
        </div>
      `,
    });

    if (info.notConfigured) {
      return {
        success: false,
        error: 'Gmail/SMTP credentials not active. Please enter your credentials and try again.',
      };
    }

    return {
      success: true,
      messageId: info.messageId,
    };
  } catch (err) {
    console.error('[EmailService] Test email failed:', err.message);
    return {
      success: false,
      error: err.message,
    };
  }
}

/**
 * Format date-only display for drive schedules
 */
function formatDriveDate(dateStr) {
  if (!dateStr) return 'To be announced';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return String(dateStr);
    return d.toLocaleDateString('en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return String(dateStr);
  }
}

function buildRoundsSummaryHtml(drive) {
  const rounds = Array.isArray(drive.rounds) ? drive.rounds : [];
  if (rounds.length === 0) {
    return `<p style="margin:0; font-size:13px; color:#475569;">${drive.selectionProcess || 'Selection rounds will be shared shortly.'}</p>`;
  }
  return `
    <ul style="margin:0; padding-left:18px; font-size:13px; color:#334155; line-height:1.7;">
      ${rounds
        .map(
          (r) =>
            `<li><strong>${r.name}</strong>${r.scheduledDate ? ` — <span style="color:#0284c7;">${formatDriveDate(r.scheduledDate)}</span>` : ''}</li>`
        )
        .join('')}
    </ul>
  `;
}

/**
 * Build HTML template for Department Placement Coordinator (DPC) notification when a new drive is published
 */
function buildDriveStaffHtml({ staff, drive, departmentStudentCount }) {
  const collegeName = process.env.COLLEGE_NAME || 'NSCET - Nadar Saraswathi College of Engineering & Technology';
  const rolesText = Array.isArray(drive.roles) && drive.roles.length > 0 ? drive.roles.join(', ') : drive.role;
  const deptsText = Array.isArray(drive.eligibleDepartments) ? drive.eligibleDepartments.join(', ') : '';

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>New Placement Drive Alert - ${drive.companyName}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; margin: 0; padding: 24px; color: #1e293b; }
    .card { max-width: 620px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.08); border: 1px solid #e2e8f0; }
    .header { background: linear-gradient(135deg, #0b1d37 0%, #1e3a8a 100%); color: #ffffff; padding: 26px 24px; text-align: center; }
    .header h1 { margin: 0 0 6px 0; font-size: 20px; font-weight: 800; color: #fbbf24; }
    .header p { margin: 0; font-size: 13px; color: #cbd5e1; }
    .content { padding: 28px; }
    .badge { display: inline-block; background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 700; margin-bottom: 14px; text-transform: uppercase; }
    .details-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 18px; margin: 18px 0; }
    .detail-row { display: flex; justify-content: space-between; padding: 7px 0; border-bottom: 1px dashed #cbd5e1; font-size: 13px; gap: 12px; }
    .detail-row:last-child { border-bottom: none; }
    .detail-label { color: #64748b; font-weight: 600; }
    .detail-value { color: #0f172a; font-weight: 700; text-align: right; }
    .section-box { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 16px; margin-bottom: 16px; }
    .footer { background: #f8fafc; padding: 18px 24px; text-align: center; border-top: 1px solid #e2e8f0; font-size: 12px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <h1>${collegeName}</h1>
      <p>Placement Cell • Department Placement Coordinator (DPC) Alert</p>
    </div>
    <div class="content">
      <div class="badge">📢 New Campus Drive • ${staff.department} DPC</div>
      <h2 style="font-size:18px; margin:0 0 10px 0; color:#0f172a;">Dear ${staff.name},</h2>
      <p style="font-size:14px; line-height:1.6; color:#475569; margin:0 0 16px 0;">
        A new campus placement drive for <strong>${drive.companyName}</strong> has been published for your department
        (<strong>${staff.department}</strong>). Notification emails have also been triggered to
        <strong>${departmentStudentCount}</strong> student(s) in your department.
      </p>

      <div class="details-box">
        <div class="detail-row"><span class="detail-label">🏢 Company:</span><span class="detail-value">${drive.companyName} (Visit ${drive.visitNumber || 1})</span></div>
        <div class="detail-row"><span class="detail-label">💼 Role(s):</span><span class="detail-value">${rolesText}</span></div>
        <div class="detail-row"><span class="detail-label">💰 Package (CTC):</span><span class="detail-value" style="color:#059669;">₹${drive.package} LPA</span></div>
        <div class="detail-row"><span class="detail-label">📍 Location:</span><span class="detail-value">${drive.jobLocation || 'Campus / Hybrid'}</span></div>
        <div class="detail-row"><span class="detail-label">📅 Drive Date:</span><span class="detail-value">${formatDriveDate(drive.driveDate)}</span></div>
        <div class="detail-row"><span class="detail-label">⏰ Registration Deadline:</span><span class="detail-value" style="color:#dc2626;">${formatDriveDate(drive.registrationDeadline)}</span></div>
        <div class="detail-row"><span class="detail-label">🎓 Eligible Departments:</span><span class="detail-value">${deptsText}</span></div>
        <div class="detail-row"><span class="detail-label">📊 Criteria:</span><span class="detail-value">CGPA ≥ ${drive.minCgpa ?? 0} | Max Arrears: ${drive.maxCurrentArrears ?? 0} | 10th/12th ≥ ${drive.minTenthMarks ?? 0}%/${drive.minTwelfthMarks ?? 0}%</span></div>
      </div>

      <div class="section-box">
        <div style="font-size:13px; font-weight:700; color:#0f172a; margin-bottom:8px;">🎯 Recruitment Rounds Schedule</div>
        ${buildRoundsSummaryHtml(drive)}
      </div>

      ${drive.jobDescription ? `
      <div class="section-box">
        <div style="font-size:13px; font-weight:700; color:#0f172a; margin-bottom:6px;">📝 Job Description / Requirements</div>
        <div style="font-size:13px; color:#475569; line-height:1.5;">${drive.jobDescription.replace(/\n/g, '<br/>')}</div>
      </div>` : ''}

      <p style="font-size:13px; color:#334155; line-height:1.5; margin-top:16px;">
        As the ${staff.department} Department Placement Coordinator (DPC), kindly coordinate with your students to ensure timely registration and preparation before
        <strong>${formatDriveDate(drive.registrationDeadline)}</strong>.
      </p>
      <p style="margin-top:20px; font-size:13px; color:#334155;">
        Regards,<br/><strong>Training & Placement Cell</strong><br/>${collegeName}
      </p>
    </div>
    <div class="footer">Automated Department Placement Coordinator (DPC) Alert • Campus Placement CRM</div>
  </div>
</body>
</html>
  `;
}

/**
 * Build HTML template for Student notification when a new drive is published for their department
 */
function buildDriveStudentHtml({ student, drive }) {
  const collegeName = process.env.COLLEGE_NAME || 'NSCET - Nadar Saraswathi College of Engineering & Technology';
  const rolesText = Array.isArray(drive.roles) && drive.roles.length > 0 ? drive.roles.join(', ') : drive.role;

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>New Campus Placement Drive - ${drive.companyName}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; margin: 0; padding: 24px; color: #1e293b; }
    .card { max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.08); border: 1px solid #e2e8f0; }
    .header { background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%); color: #ffffff; padding: 26px 24px; text-align: center; }
    .header h1 { margin: 0 0 6px 0; font-size: 20px; font-weight: 800; color: #38bdf8; }
    .header p { margin: 0; font-size: 13px; color: #cbd5e1; }
    .content { padding: 28px; }
    .badge { display: inline-block; background: #ecfdf5; color: #059669; border: 1px solid #a7f3d0; padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 700; margin-bottom: 14px; text-transform: uppercase; }
    .details-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 18px; margin: 18px 0; }
    .detail-row { display: flex; justify-content: space-between; padding: 7px 0; border-bottom: 1px dashed #cbd5e1; font-size: 13px; gap: 12px; }
    .detail-row:last-child { border-bottom: none; }
    .detail-label { color: #64748b; font-weight: 600; }
    .detail-value { color: #0f172a; font-weight: 700; text-align: right; }
    .section-box { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 16px; margin-bottom: 16px; }
    .footer { background: #f8fafc; padding: 18px 24px; text-align: center; border-top: 1px solid #e2e8f0; font-size: 12px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <h1>${collegeName}</h1>
      <p>Training & Placement Cell • Campus Drive Announcement</p>
    </div>
    <div class="content">
      <div class="badge">🚀 New Placement Opportunity • ${student.department}</div>
      <h2 style="font-size:18px; margin:0 0 10px 0; color:#0f172a;">Dear ${student.name} (${student.rollNumber}),</h2>
      <p style="font-size:14px; line-height:1.6; color:#475569; margin:0 0 16px 0;">
        <strong>${drive.companyName}</strong> is conducting a campus recruitment drive open to your department (<strong>${student.department}</strong>).
        Review the drive details and eligibility criteria below and apply before the deadline via the Student Portal.
      </p>

      <div class="details-box">
        <div class="detail-row"><span class="detail-label">🏢 Company:</span><span class="detail-value">${drive.companyName}</span></div>
        <div class="detail-row"><span class="detail-label">💼 Role(s):</span><span class="detail-value">${rolesText}</span></div>
        <div class="detail-row"><span class="detail-label">💰 CTC Package:</span><span class="detail-value" style="color:#059669;">₹${drive.package} LPA</span></div>
        <div class="detail-row"><span class="detail-label">📍 Location:</span><span class="detail-value">${drive.jobLocation || 'Campus / Hybrid'}</span></div>
        <div class="detail-row"><span class="detail-label">📅 Drive Date:</span><span class="detail-value">${formatDriveDate(drive.driveDate)}</span></div>
        <div class="detail-row"><span class="detail-label">⏰ Registration Deadline:</span><span class="detail-value" style="color:#dc2626;">${formatDriveDate(drive.registrationDeadline)}</span></div>
        <div class="detail-row"><span class="detail-label">✅ Eligibility:</span><span class="detail-value">CGPA ≥ ${drive.minCgpa ?? 0} | Max Arrears: ${drive.maxCurrentArrears ?? 0} | 10th/12th ≥ ${drive.minTenthMarks ?? 0}%/${drive.minTwelfthMarks ?? 0}%</span></div>
      </div>

      <div class="section-box">
        <div style="font-size:13px; font-weight:700; color:#0f172a; margin-bottom:8px;">🎯 Selection Process</div>
        ${buildRoundsSummaryHtml(drive)}
      </div>

      ${drive.applicationLink ? `
      <p style="font-size:13px; color:#1e40af; background:#eff6ff; padding:10px 14px; border-radius:8px; border:1px solid #bfdbfe;">
        🔗 <strong>External Registration Link:</strong> <a href="${drive.applicationLink}" target="_blank" rel="noreferrer">${drive.applicationLink}</a>
      </p>` : ''}

      <p style="margin-top:20px; font-size:13px; color:#334155;">
        Best wishes,<br/><strong>Placement & Training Cell</strong><br/>${collegeName}
      </p>
    </div>
    <div class="footer">Automated Campus Placement Alert • Check the Student Portal to apply</div>
  </div>
</body>
</html>
  `;
}

/**
 * Build HTML template for Official Offer Letter Ready notification
 */
function buildOfferLetterHtml({
  student,
  drive,
  role,
  package: pkg,
  offerLetterName,
  offerLetterUrl,
  customMessage,
}) {
  const collegeName = process.env.COLLEGE_NAME || 'NSCET - Nadar Saraswathi College of Engineering & Technology';
  const isExternalLink = typeof offerLetterUrl === 'string' && /^https?:\/\//i.test(offerLetterUrl);

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Official Offer Letter Ready - ${drive.companyName}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; margin: 0; padding: 24px; color: #1e293b; }
    .card { max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 15px 35px rgba(0,0,0,0.1); border: 1px solid #e2e8f0; }
    .header { background: linear-gradient(135deg, #0b1d37 0%, #047857 100%); color: #ffffff; padding: 28px 24px; text-align: center; }
    .header h1 { margin: 0 0 6px 0; font-size: 22px; font-weight: 800; color: #fef08a; }
    .header p { margin: 0; font-size: 13px; color: #d1fae5; }
    .content { padding: 28px; }
    .badge { display: inline-block; background: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 700; margin-bottom: 14px; text-transform: uppercase; }
    .details-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 18px; margin: 18px 0; }
    .detail-row { display: flex; justify-content: space-between; padding: 7px 0; border-bottom: 1px dashed #cbd5e1; font-size: 13px; gap: 12px; }
    .detail-row:last-child { border-bottom: none; }
    .detail-label { color: #64748b; font-weight: 600; }
    .detail-value { color: #0f172a; font-weight: 700; text-align: right; }
    .cta-btn { display: inline-block; background: #059669; color: #ffffff !important; padding: 11px 22px; border-radius: 8px; font-weight: 700; text-decoration: none; font-size: 14px; }
    .footer { background: #f8fafc; padding: 18px 24px; text-align: center; border-top: 1px solid #e2e8f0; font-size: 12px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <h1>📄 OFFICIAL OFFER LETTER READY</h1>
      <p>${collegeName} • Placement & Training Cell</p>
    </div>
    <div class="content">
      <div class="badge">✓ Offer Letter Uploaded • ${drive.companyName}</div>
      <h2 style="font-size:18px; margin:0 0 10px 0; color:#0f172a;">Dear ${student.name} (${student.rollNumber}),</h2>
      <p style="font-size:14px; line-height:1.6; color:#475569; margin:0 0 16px 0;">
        Your official Offer Letter from <strong>${drive.companyName}</strong> has been received and uploaded by the Placement Cell.
        You can view and download it anytime from your <strong>Student Portal Dashboard</strong>.
      </p>

      ${customMessage ? `<p style="font-size:13.5px; line-height:1.55; color:#1e293b; background:#eff6ff; padding:12px 14px; border-radius:8px; border:1px solid #bfdbfe;">${customMessage.replace(/\n/g, '<br/>')}</p>` : ''}

      <div class="details-box">
        <div class="detail-row"><span class="detail-label">🏢 Company:</span><span class="detail-value">${drive.companyName}</span></div>
        <div class="detail-row"><span class="detail-label">💼 Offered Role:</span><span class="detail-value">${role || drive.role}</span></div>
        <div class="detail-row"><span class="detail-label">💰 CTC Package:</span><span class="detail-value" style="color:#059669;">₹${pkg || drive.package} LPA</span></div>
        <div class="detail-row"><span class="detail-label">📄 Document File:</span><span class="detail-value">${offerLetterName || 'Offer_Letter.pdf'}</span></div>
      </div>

      ${isExternalLink ? `
      <div style="text-align:center; margin:18px 0;">
        <a href="${offerLetterUrl}" target="_blank" rel="noreferrer" class="cta-btn">📄 Open / Download Offer Letter</a>
      </div>` : `
      <div style="background:#f0fdf4; border-left:4px solid #10b981; padding:12px 16px; border-radius:6px; font-size:13px; color:#065f46; margin:16px 0;">
        <strong>📥 How to Download:</strong> Log in to the <strong>NSCET Student Portal</strong> (Roll No: <code>${student.rollNumber}</code>) and click <strong>Download Offer Letter</strong> on your Dashboard or Drives page.
      </div>`}

      <p style="margin-top:20px; font-size:13px; color:#334155;">
        Congratulations once again!<br/><br/>
        Warm regards,<br/>
        <strong>Placement & Training Cell</strong><br/>
        ${collegeName}
      </p>
    </div>
    <div class="footer">Official Offer Letter Notification • ${collegeName}</div>
  </div>
</body>
</html>
  `;
}

/**
 * Shared email dispatch helper (tries EmailJS if configured, then Nodemailer SMTP/Gmail)
 */
async function dispatchEmail({
  toEmail,
  toName,
  subject,
  textMessage,
  html,
  templateParams = {},
  templateIdOverride = null,
  attachments = [],
}) {
  let emailJsError = null;
  if (
    process.env.EMAILJS_SERVICE_ID &&
    (templateIdOverride || process.env.EMAILJS_TEMPLATE_ID) &&
    (process.env.EMAILJS_PUBLIC_KEY || process.env.EMAILJS_USER_ID)
  ) {
    const emailJsRes = await sendViaEmailJS({
      toEmail,
      toName,
      subject,
      message: textMessage,
      templateParams,
      templateIdOverride,
    });

    if (emailJsRes.success) {
      return emailJsRes;
    }
    emailJsError = emailJsRes.error;
    console.warn('[EmailService] EmailJS send attempt failed, trying fallback:', emailJsRes.error);
  }

  try {
    const transporter = await getTransporter();
    const fromAddress =
      process.env.EMAIL_FROM ||
      (process.env.GMAIL_USER ? `"Placement Cell" <${process.env.GMAIL_USER.trim()}>` : '"Placement Cell" <placements@nscet.ac.in>');

    const mailOptions = {
      from: fromAddress,
      to: toEmail,
      subject,
      html,
    };
    if (Array.isArray(attachments) && attachments.length > 0) {
      mailOptions.attachments = attachments;
    }

    const info = await transporter.sendMail(mailOptions);

    if (info.notConfigured || info.simulated) {
      return {
        success: false,
        notConfigured: true,
        recipient: toEmail,
        error: emailJsError || 'Email credentials not configured in server/.env',
        message: emailJsError || 'Email credentials not configured in server/.env',
      };
    }

    return {
      success: true,
      messageId: info.messageId,
      recipient: toEmail,
    };
  } catch (error) {
    const isNetworkBlocked =
      error.code === 'ECONNREFUSED' ||
      error.code === 'ETIMEDOUT' ||
      (error.message && error.message.includes('ECONNREFUSED'));
    console.warn(`[EmailService] SMTP dispatch note for ${toEmail}:`, error.message);
    const failureMsg =
      emailJsError ||
      (isNetworkBlocked
        ? 'Local network blocks SMTP port 465/587. Please verify network/firewall or EmailJS settings.'
        : error.message);
    return {
      success: false,
      networkBlocked: isNetworkBlocked,
      recipient: toEmail,
      error: failureMsg,
      message: failureMsg,
    };
  }
}

/**
 * Send email notification when an official Offer Letter is uploaded/issued for a placed student
 */
async function sendOfferLetterEmail({
  student,
  drive,
  role,
  package: pkg,
  offerLetterName,
  offerLetterUrl,
  customSubject,
  customMessage,
}) {
  const offeredRole = role || drive.role;
  const offeredPkg = pkg || drive.package;
  const docName = offerLetterName || `${drive.companyName}_Offer_Letter_${student.rollNumber}.pdf`;
  const isExternalLink = typeof offerLetterUrl === 'string' && /^https?:\/\//i.test(offerLetterUrl);
  const isDataUrl = typeof offerLetterUrl === 'string' && offerLetterUrl.startsWith('data:');

  const subject =
    customSubject ||
    `📄 Official Offer Letter Ready: ${drive.companyName} (${offeredRole} - ₹${offeredPkg} LPA)`;

  const html = buildOfferLetterHtml({
    student,
    drive,
    role: offeredRole,
    package: offeredPkg,
    offerLetterName: docName,
    offerLetterUrl,
    customMessage,
  });

  const accessSummary = isExternalLink
    ? `Direct Offer Letter Link: ${offerLetterUrl} (Also available on your NSCET Student Portal Dashboard)`
    : 'Available for download on your NSCET Student Portal Dashboard (Dashboard → My Placement Offers & Offer Letters).';

  const instructionsText = [
    customMessage ? customMessage.trim() : '',
    isExternalLink
      ? `Open or download your Offer Letter here: ${offerLetterUrl}. It is also saved in your NSCET Student Portal Dashboard.`
      : `Log in to the NSCET Student Portal (Roll No: ${student.rollNumber}) and click "Download Offer Letter" on your Dashboard or Placement Drives tab.`,
  ]
    .filter(Boolean)
    .join(' ');

  return dispatchEmail({
    toEmail: student.email,
    toName: student.name,
    subject,
    textMessage: `Dear ${student.name} (${student.rollNumber}), your official Offer Letter from ${drive.companyName} (${offeredRole}, ₹${offeredPkg} LPA) has been uploaded (${docName}). ${accessSummary}`,
    html,
    attachments: isDataUrl ? [{ filename: docName, path: offerLetterUrl }] : [],
    templateParams: {
      badge_text: `📄 Offer Letter Ready — ${drive.companyName}`,
      intro_message: `Your official Offer Letter from ${drive.companyName} for the role of ${offeredRole} (₹${offeredPkg} LPA) has been uploaded by the NSCET Placement Cell and published to your Student Dashboard.`,
      meta_label_1: 'Roll No',
      meta_value_1: student.rollNumber || '-',
      meta_label_2: 'Department',
      meta_value_2: student.department || '-',
      meta_label_3: 'Status',
      meta_value_3: 'Offer Letter Ready',
      stage_heading: 'OFFICIAL OFFER LETTER',
      round_name: `${offeredRole} • ₹${offeredPkg} LPA`,
      date_label: 'OFFER LETTER FILE',
      scheduled_date: docName,
      venue_label: 'HOW TO DOWNLOAD',
      venue: accessSummary,
      instructions_heading: 'Offer Letter Download Instructions',
      instructions: instructionsText,
      company_name: drive.companyName,
      role: offeredRole,
      package: `₹${offeredPkg} LPA`,
      custom_message: customMessage || '',
      student_roll: student.rollNumber || '',
      student_dept: student.department || '',
    },
  });
}

/**
 * Send email notification to a department placement staff member when a drive is published
 */
async function sendDriveStaffNotificationEmail({ staff, drive, departmentStudentCount = 0 }) {
  const rolesText = Array.isArray(drive.roles) && drive.roles.length > 0 ? drive.roles.join(', ') : drive.role;
  const roundsText = Array.isArray(drive.rounds) && drive.rounds.length > 0
    ? drive.rounds.map((r) => `${r.name}${r.scheduledDate ? ` (${formatDriveDate(r.scheduledDate)})` : ''}`).join(' → ')
    : (drive.selectionProcess || 'To be announced');
  const subject = `[Placement Cell] Upcoming Drive Alert: ${drive.companyName} (${rolesText}) - ${staff.department} DPC`;
  const html = buildDriveStaffHtml({ staff, drive, departmentStudentCount });
  const deadlineText = formatDriveDate(drive.registrationDeadline);

  return dispatchEmail({
    toEmail: staff.email,
    toName: staff.name,
    subject,
    textMessage: `Dear ${staff.name}, an upcoming campus placement drive with ${drive.companyName} has been scheduled for the ${staff.department} department. Role(s): ${rolesText} | Package: ₹${drive.package} LPA | Drive Date: ${formatDriveDate(drive.driveDate)} | Registration Deadline: ${deadlineText} | Rounds: ${roundsText}. ${departmentStudentCount} ${staff.department} student(s) have been notified.`,
    html,
    templateIdOverride: process.env.EMAILJS_DRIVE_TEMPLATE_ID || null,
    templateParams: {
      badge_text: `📢 Upcoming Placement Drive — ${staff.department} DPC`,
      intro_message: `The NSCET Placement & Training Cell has published an upcoming campus placement drive with ${drive.companyName} for the ${staff.department} department. Kindly coordinate with your department students to ensure timely registration before ${deadlineText}.`,
      meta_label_1: 'Coordinator Role',
      meta_value_1: `${staff.department} DPC`,
      meta_label_2: 'Department',
      meta_value_2: staff.department,
      meta_label_3: 'Drive Status',
      meta_value_3: drive.status || 'Upcoming Drive',
      stage_heading: 'UPCOMING PLACEMENT DRIVE',
      round_name: `${rolesText} • ₹${drive.package} LPA`,
      date_label: 'DRIVE DATE & REGISTRATION DEADLINE',
      scheduled_date: `${formatDriveDate(drive.driveDate)} (Deadline: ${deadlineText})`,
      venue_label: 'LOCATION & RECRUITMENT ROUNDS',
      venue: `${drive.jobLocation || 'Campus / Hybrid'} • ${roundsText}`,
      instructions_heading: 'Coordinator Action & Eligibility Criteria',
      instructions: `Eligibility: CGPA ≥ ${drive.minCgpa ?? 0}, Max Arrears: ${drive.maxCurrentArrears ?? 0}, 10th/12th ≥ ${drive.minTenthMarks ?? 0}%/${drive.minTwelfthMarks ?? 0}%. Total ${departmentStudentCount} ${staff.department} student(s) notified.`,
      to_role: `${staff.department} Department Placement Coordinator (DPC)`,
      company_name: drive.companyName,
      role: rolesText,
      package: `₹${drive.package} LPA`,
      drive_date: formatDriveDate(drive.driveDate),
      registration_deadline: deadlineText,
      department: staff.department,
      student_roll: `${staff.department} DPC`,
      student_dept: staff.department,
    },
  });
}

/**
 * Send email notification to a student in an eligible department when a drive is published
 */
async function sendDriveStudentNotificationEmail({ student, drive }) {
  const rolesText = Array.isArray(drive.roles) && drive.roles.length > 0 ? drive.roles.join(', ') : drive.role;
  const roundsText = Array.isArray(drive.rounds) && drive.rounds.length > 0
    ? drive.rounds.map((r) => `${r.name}${r.scheduledDate ? ` (${formatDriveDate(r.scheduledDate)})` : ''}`).join(' → ')
    : (drive.selectionProcess || 'To be announced');
  const subject = `📢 Upcoming Campus Placement Drive: ${drive.companyName} - ${rolesText} (₹${drive.package} LPA)`;
  const html = buildDriveStudentHtml({ student, drive });
  const deadlineText = formatDriveDate(drive.registrationDeadline);

  return dispatchEmail({
    toEmail: student.email,
    toName: student.name,
    subject,
    textMessage: `Dear ${student.name} (${student.rollNumber}), an upcoming campus placement drive with ${drive.companyName} is now open for the ${student.department} department. Role(s): ${rolesText} | Package: ₹${drive.package} LPA | Drive Date: ${formatDriveDate(drive.driveDate)} | Registration Deadline: ${deadlineText} | Selection Process: ${roundsText}.`,
    html,
    templateIdOverride: process.env.EMAILJS_DRIVE_TEMPLATE_ID || null,
    templateParams: {
      badge_text: `🚀 Upcoming Placement Drive — ${student.department}`,
      intro_message: `The NSCET Placement & Training Cell is pleased to inform you about an upcoming campus placement drive with ${drive.companyName} open to the ${student.department} department. Review the criteria below and register on the Student Portal before ${deadlineText}.`,
      meta_label_1: 'Roll No',
      meta_value_1: student.rollNumber || '-',
      meta_label_2: 'Department',
      meta_value_2: student.department || '-',
      meta_label_3: 'Drive Status',
      meta_value_3: drive.status || 'Upcoming Drive',
      stage_heading: 'UPCOMING PLACEMENT DRIVE',
      round_name: `${rolesText} • ₹${drive.package} LPA`,
      date_label: 'DRIVE DATE & REGISTRATION DEADLINE',
      scheduled_date: `${formatDriveDate(drive.driveDate)} (Deadline: ${deadlineText})`,
      venue_label: 'LOCATION & SELECTION ROUNDS',
      venue: `${drive.jobLocation || 'Campus / Hybrid'} • ${roundsText}`,
      instructions_heading: 'Eligibility & Registration Instructions',
      instructions: `Eligibility: CGPA ≥ ${drive.minCgpa ?? 0}, Max Arrears: ${drive.maxCurrentArrears ?? 0}, 10th/12th ≥ ${drive.minTenthMarks ?? 0}%/${drive.minTwelfthMarks ?? 0}%.${drive.applicationLink ? ` Apply link: ${drive.applicationLink}` : ' Log in to the NSCET Student Portal to apply.'}`,
      to_role: 'Student',
      company_name: drive.companyName,
      role: rolesText,
      package: `₹${drive.package} LPA`,
      drive_date: formatDriveDate(drive.driveDate),
      registration_deadline: deadlineText,
      student_roll: student.rollNumber || '',
      student_dept: student.department || '',
    },
  });
}

async function runInBatches(items, batchSize, worker) {
  const results = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const settled = await Promise.allSettled(chunk.map(worker));
    for (const s of settled) {
      results.push(s.status === 'fulfilled' ? s.value : { success: false, error: s.reason?.message || 'Unknown error' });
    }
  }
  return results;
}

const canonicalDept = (dept) => {
  const up = String(dept || '').trim().toUpperCase();
  return up === 'MECH' ? 'ME' : up;
};

/**
 * Automatically dispatches drive notification emails to:
 * 1. Respective Department Placement Coordinators (DPC) in the DPC directory
 * 2. All students in the selected eligibleDepartments (across all batches)
 */
async function sendDrivePublishNotifications(drive) {
  const selectedDepts = Array.isArray(drive.eligibleDepartments) && drive.eligibleDepartments.length > 0
    ? drive.eligibleDepartments.map(canonicalDept).filter(Boolean)
    : ['CSE', 'IT', 'AIDS', 'AIML', 'ECE', 'EEE', 'ME', 'CE'];

  const targetDepts = Array.from(new Set(selectedDepts));

  const [dpcs, students] = await Promise.all([
    Dpc.find({
      department: { $in: targetDepts },
      isActive: { $ne: false },
      email: { $exists: true, $ne: '' },
    }).lean(),
    Student.find({
      department: { $in: targetDepts },
      email: { $exists: true, $ne: '' },
    })
      .select('name rollNumber email department batch')
      .lean(),
  ]);

  // Deduplicate DPCs & students by email
  const seenStaffEmails = new Set();
  const staffRecipients = [];
  for (const dpc of dpcs) {
    const cleanEmail = String(dpc.email || '').trim().toLowerCase();
    if (!EMAIL_REGEX.test(cleanEmail) || seenStaffEmails.has(cleanEmail)) continue;
    seenStaffEmails.add(cleanEmail);
    staffRecipients.push({ ...dpc, email: cleanEmail });
  }

  const deptStudentCounts = {};
  const seenStudentEmails = new Set();
  const studentRecipients = [];
  for (const s of students) {
    const deptKey = canonicalDept(s.department);
    deptStudentCounts[deptKey] = (deptStudentCounts[deptKey] || 0) + 1;
    const cleanEmail = String(s.email || '').trim().toLowerCase();
    if (!EMAIL_REGEX.test(cleanEmail) || seenStudentEmails.has(cleanEmail)) continue;
    seenStudentEmails.add(cleanEmail);
    studentRecipients.push({ ...s, email: cleanEmail });
  }

  const coveredDepts = new Set(staffRecipients.map((f) => canonicalDept(f.department)));
  const missingEmailDepts = selectedDepts.filter((d) => !coveredDepts.has(d));

  if (!isEmailConfigured()) {
    return {
      configured: false,
      totalStaffMatched: staffRecipients.length,
      staffNotified: 0,
      staffFailed: 0,
      totalStudentsMatched: studentRecipients.length,
      studentsNotified: 0,
      studentsFailed: 0,
      missingEmailDepts,
      queuedInBackground: false,
      errors: [],
    };
  }

  const staffResults = await runInBatches(staffRecipients, 5, (staff) =>
    sendDriveStaffNotificationEmail({
      staff,
      drive,
      departmentStudentCount: deptStudentCounts[canonicalDept(staff.department)] || 0,
    })
  );

  const staffNotified = staffResults.filter((r) => r.success).length;
  const staffFailed = staffResults.length - staffNotified;

  let studentsNotified = 0;
  let studentsFailed = 0;
  let queuedInBackground = false;
  const studentErrors = [];

  if (studentRecipients.length <= 100) {
    const studentResults = await runInBatches(studentRecipients, 5, (student) =>
      sendDriveStudentNotificationEmail({ student, drive })
    );
    studentsNotified = studentResults.filter((r) => r.success).length;
    studentsFailed = studentResults.length - studentsNotified;
    studentResults.forEach((r) => {
      if (!r.success && r.error && studentErrors.length < 3) studentErrors.push(r.error);
    });
  } else {
    queuedInBackground = true;
    setImmediate(() => {
      runInBatches(studentRecipients, 5, (student) =>
        sendDriveStudentNotificationEmail({ student, drive })
      )
        .then((resList) => {
          const ok = resList.filter((r) => r.success).length;
          console.log(`[DriveNotify] Background student emails complete for ${drive.companyName}: ${ok}/${resList.length}`);
        })
        .catch((err) => {
          console.error('[DriveNotify] Background student emails error:', err.message);
        });
    });
  }

  const staffErrors = staffResults
    .filter((r) => !r.success && r.error)
    .map((r) => r.error)
    .slice(0, 3);

  const errors = Array.from(new Set([...staffErrors, ...studentErrors])).slice(0, 3);

  console.log(
    `[DriveNotify] ${drive.companyName}: Staff ${staffNotified}/${staffRecipients.length}, Students ${
      queuedInBackground ? `queued (${studentRecipients.length})` : `${studentsNotified}/${studentRecipients.length}`
    }`
  );

  return {
    configured: true,
    totalStaffMatched: staffRecipients.length,
    staffNotified,
    staffFailed,
    totalStudentsMatched: studentRecipients.length,
    studentsNotified,
    studentsFailed,
    missingEmailDepts,
    queuedInBackground,
    errors,
  };
}

module.exports = {
  isEmailConfigured,
  getTransporter,
  resetTransporter,
  sendTestEmail,
  sendRoundShortlistEmail,
  sendFinalSelectionEmail,
  sendOfferLetterEmail,
  sendDriveStaffNotificationEmail,
  sendDriveStudentNotificationEmail,
  sendDrivePublishNotifications,
  buildRoundShortlistHtml,
  buildFinalSelectionHtml,
  buildOfferLetterHtml,
  buildDriveStaffHtml,
  buildDriveStudentHtml,
};
