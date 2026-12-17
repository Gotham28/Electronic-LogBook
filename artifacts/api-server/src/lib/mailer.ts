// Names, registration numbers and passwords come from user input (self-registration included),
// so every value placed in an HTML template goes through this first.

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function wrapEmail(title: string, innerHtml: string) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <title>${title}</title>
</head>
<body style="margin:0; padding:0; background-color:#e8eef3;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#e8eef3;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px; max-width:600px; background-color:#ffffff;">
          <tr>
            <td style="background-color:#0f766e; padding:28px 40px;">
              <p style="margin:0; font-family:Arial, Helvetica, sans-serif; font-size:11px; letter-spacing:1.6px; text-transform:uppercase; color:#99f6e4;">Gothos Labs</p>
              <p style="margin:8px 0 0; font-family:Arial, Helvetica, sans-serif; font-size:22px; font-weight:bold; color:#ffffff;">E-LogBook</p>
            </td>
          </tr>
          <tr>
            <td style="padding:36px 40px 8px; font-family:Arial, Helvetica, sans-serif;">
              ${innerHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:24px 40px 32px; font-family:Arial, Helvetica, sans-serif; border-top:1px solid #e2e8f0; background-color:#f8fafc;">
              <p style="margin:0; font-size:13px; font-weight:bold; color:#334155;">E-Logbook Support Team</p>
              <p style="margin:6px 0 0; font-size:12px; color:#64748b; line-height:1.6;">
                +91 9037382416 &nbsp;|&nbsp;
                <a href="mailto:gothoslabs@gmail.com" style="color:#0f766e; text-decoration:none;">gothoslabs@gmail.com</a>
              </p>
              <p style="margin:16px 0 0; font-size:11px; color:#94a3b8;">This is an automated message. Please do not reply directly to this email.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function credentialRow(label: string, valueHtml: string, last = false) {
  const border = last ? "" : "border-bottom:1px solid #d1fae5;";
  return `<tr>
    <td style="padding:10px 0; ${border} width:34%; font-family:Arial, Helvetica, sans-serif; font-size:12px; color:#64748b; vertical-align:top;">${label}</td>
    <td style="padding:10px 0; ${border} font-family:Arial, Helvetica, sans-serif; font-size:14px; color:#0f172a; font-weight:bold;">${valueHtml}</td>
  </tr>`;
}

export type EmailFailure = "missing_configuration" | "network_failure" | "provider_rejected";
export type NameChangeEmailFailure =
  | "missing_configuration"
  | "network_failure"
  | "rate_limited"
  | "transient_provider_failure"
  | "concurrent_idempotent_request"
  | "invalid_idempotent_request"
  | "permanent_provider_rejection";

export class EmailDeliveryError extends Error {
  constructor(
    public readonly failure: EmailFailure,
    public readonly providerStatus?: number,
    public readonly providerCode?: "concurrent_idempotent_requests" | "invalid_idempotent_request" | "unknown",
  ) {
    super(failure === "provider_rejected" && providerStatus
      ? `Email provider rejected request (${providerStatus})`
      : failure === "network_failure" ? "Email provider network failure or timeout" : "Email service is not configured");
    this.name = "EmailDeliveryError";
  }
}

export function getEmailFailure(error: unknown): { failure: EmailFailure; providerStatus?: number } {
  if (error instanceof EmailDeliveryError) {
    return { failure: error.failure, ...(error.providerStatus ? { providerStatus: error.providerStatus } : {}) };
  }
  return { failure: "network_failure" };
}

export function getNameChangeEmailFailure(error: unknown): {
  failure: NameChangeEmailFailure;
  providerStatus?: number;
} {
  if (!(error instanceof EmailDeliveryError)) return { failure: "network_failure" };
  if (error.failure === "missing_configuration") return { failure: "missing_configuration" };
  if (error.failure === "network_failure") return { failure: "network_failure" };
  if (error.providerStatus === 429) return { failure: "rate_limited", providerStatus: 429 };
  if (error.providerStatus && error.providerStatus >= 500) {
    return { failure: "transient_provider_failure", providerStatus: error.providerStatus };
  }
  if (error.providerStatus === 409 && error.providerCode === "concurrent_idempotent_requests") {
    return { failure: "concurrent_idempotent_request", providerStatus: 409 };
  }
  if (error.providerStatus === 409 && error.providerCode === "invalid_idempotent_request") {
    return { failure: "invalid_idempotent_request", providerStatus: 409 };
  }
  return {
    failure: "permanent_provider_rejection",
    ...(error.providerStatus ? { providerStatus: error.providerStatus } : {}),
  };
}

async function sendEmailPayload(payload: string, idempotencyKey?: string): Promise<void> {
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) {
    throw new EmailDeliveryError("missing_configuration");
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  let response: Response;
  try {
    response = await globalThis.fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body: payload,
      signal: controller.signal,
    });
  } catch {
    throw new EmailDeliveryError("network_failure");
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    let providerCode: "concurrent_idempotent_requests" | "invalid_idempotent_request" | "unknown" = "unknown";
    if (response.status === 409) {
      try {
        const providerError = await response.json() as { name?: unknown };
        if (providerError.name === "concurrent_idempotent_requests" || providerError.name === "invalid_idempotent_request") {
          providerCode = providerError.name;
        }
      } catch {
        // The response body is intentionally discarded; unknown 409 responses are not retried.
      }
    }
    throw new EmailDeliveryError("provider_rejected", response.status, providerCode);
  }
}

async function sendEmail(email: string, subject: string, text: string, html: string, replyTo?: string): Promise<void> {
  const payload = JSON.stringify({
    from: `"E-LogBook" <${process.env.EMAIL_FROM ?? ""}>`,
    to: email,
    subject,
    text,
    html,
    ...(replyTo ? { reply_to: replyTo } : {}),
  });
  await sendEmailPayload(payload);
}

export async function sendFrozenNameChangeEmail(payload: string, idempotencyKey: string): Promise<void> {
  await sendEmailPayload(payload, idempotencyKey);
}

export function renderNameChangeEmail(input: {
  hodName: string;
  previousName: string;
  newName: string;
  hodEmail: string;
  registrationNumber: string | null;
  kuhsId: string;
  departmentName: string;
  changedAt: Date;
  notificationId: string;
  appOrigin: string;
}) {
  if (!process.env.EMAIL_FROM) throw new EmailDeliveryError("missing_configuration");
  const href = new URL("/notifications/name-changes/" + input.notificationId, input.appOrigin).toString();
  const registrationLine = input.registrationNumber ? "Registration number: " + input.registrationNumber : "";
  const text = [
    "Dear " + input.hodName + ",",
    "",
    "A resident in your department has updated their profile name.",
    "",
    "Previous name: " + input.previousName,
    "Updated name: " + input.newName,
    registrationLine,
    "KUHS ID: " + input.kuhsId,
    "Department: " + input.departmentName,
    "Updated on: " + input.changedAt.toISOString(),
    "",
    "This change was made by the resident. No action is required.",
    "",
    "View name change: " + href,
  ].filter((line) => line !== "").join("\r\n");
  const html = wrapEmail(
    "Resident profile name updated",
    `<p style="margin:0;font-size:22px;font-weight:bold;color:#0f172a;">Resident profile name updated</p>
     <p style="margin:16px 0 0;font-size:15px;line-height:1.7;color:#475569;">Dear ${escapeHtml(input.hodName)},</p>
     <p style="margin:16px 0 0;font-size:15px;line-height:1.7;color:#475569;">A resident in your department has updated their profile name.</p>
     <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0;color:#334155;">
       <tr><td style="padding:5px 16px 5px 0;">Previous name</td><td style="padding:5px 0;font-weight:bold;">${escapeHtml(input.previousName)}</td></tr>
       <tr><td style="padding:5px 16px 5px 0;">Updated name</td><td style="padding:5px 0;font-weight:bold;">${escapeHtml(input.newName)}</td></tr>
       ${input.registrationNumber ? `<tr><td style="padding:5px 16px 5px 0;">Registration number</td><td style="padding:5px 0;">${escapeHtml(input.registrationNumber)}</td></tr>` : ""}
       <tr><td style="padding:5px 16px 5px 0;">KUHS ID</td><td style="padding:5px 0;">${escapeHtml(input.kuhsId)}</td></tr>
       <tr><td style="padding:5px 16px 5px 0;">Department</td><td style="padding:5px 0;">${escapeHtml(input.departmentName)}</td></tr>
       <tr><td style="padding:5px 16px 5px 0;">Updated on</td><td style="padding:5px 0;">${escapeHtml(input.changedAt.toISOString())}</td></tr>
     </table>
     <p style="margin:16px 0 0;font-size:15px;line-height:1.7;color:#475569;">This change was made by the resident. No action is required.</p>
     <p style="margin:24px 0;"><a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 20px;background:#0f766e;color:#fff;text-decoration:none;font-weight:bold;">View name change</a></p>`,
  );
  return {
    from: `"E-LogBook" <${process.env.EMAIL_FROM}>`,
    to: input.hodEmail,
    subject: "Resident profile name updated",
    text,
    html,
  };
}

export const sendOtpEmail = async (email: string, otp: string) => {
  const textTemplate = `Your verification code is: ${otp}. It expires in 10 minutes.`;
  const htmlTemplate = wrapEmail(
    "E-LogBook Registration OTP",
    `<p style="margin:0; font-size:22px; font-weight:bold; color:#0f172a;">Confirm your registration</p>
     <p style="margin:12px 0 0; font-size:15px; line-height:1.7; color:#475569;">Use this one-time code to finish creating your E-LogBook account. It expires in 10 minutes.</p>
     <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0;">
       <tr>
         <td align="center" style="background-color:#f0fdfa; border:1px solid #99f6e4; padding:22px;">
           <p style="margin:0; font-family:Arial, Helvetica, sans-serif; font-size:32px; font-weight:bold; letter-spacing:8px; color:#0f766e;">${otp}</p>
         </td>
       </tr>
     </table>
     <p style="margin:0; font-size:13px; color:#64748b; line-height:1.6;">If you did not request this code, you can ignore this email.</p>`
  );

  await sendEmail(email, "E-LogBook Registration OTP", textTemplate, htmlTemplate);
};

export const sendPasswordResetEmail = async (email: string, otp: string) => {
  const textTemplate = `Your password reset code is: ${otp}. It expires in 10 minutes.`;
  const htmlTemplate = wrapEmail(
    "E-LogBook Password Reset",
    `<p style="margin:0; font-size:22px; font-weight:bold; color:#0f172a;">Reset your password</p>
     <p style="margin:12px 0 0; font-size:15px; line-height:1.7; color:#475569;">Use this one-time code to reset your E-LogBook password. It expires in 10 minutes.</p>
     <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0;">
       <tr>
         <td align="center" style="background-color:#f0fdfa; border:1px solid #99f6e4; padding:22px;">
           <p style="margin:0; font-family:Arial, Helvetica, sans-serif; font-size:32px; font-weight:bold; letter-spacing:8px; color:#0f766e;">${otp}</p>
         </td>
       </tr>
     </table>
     <p style="margin:0; font-size:13px; color:#64748b; line-height:1.6;">If you did not request a password reset, you can ignore this email.</p>`
  );

  await sendEmail(email, "E-LogBook Password Reset", textTemplate, htmlTemplate);
};

export const sendAccountCreatedEmail = async (
  email: string,
  fullName: string,
  password: string,
  role: "hod" | "professor" | "student",
  departmentName?: string
) => {
  const roleDisplay = role === "hod" ? "HOD" : role === "student" ? "Student" : "Faculty";
  const deptDisplay = departmentName ? `, ${departmentName}` : "";
  const appUrl = process.env.APP_URL || "https://elogbookgothos.in";
  const html = { fullName: escapeHtml(fullName), email: escapeHtml(email), password: escapeHtml(password),
    deptDisplay: escapeHtml(deptDisplay), appUrl: escapeHtml(appUrl) };

  const textTemplate = `Dear ${fullName},

We are pleased to inform you that your account for the E-Logbook Application has been successfully created.

The E-Logbook is a secure digital platform designed to streamline record-keeping, improve data accuracy, and simplify daily logging, monitoring, and reporting. It replaces traditional paper-based logbooks with a centralized digital workflow.

Your E-Logbook Account Credentials
---
Role:             ${roleDisplay}${deptDisplay}
Username:         ${email}
Password:         ${password}
Application URL:  ${appUrl}
---

For security, please do not share your credentials. We strongly recommend changing your password after your first login.

Key Features:
- Centralized Digital Entry: Record and review data from any device.
- Automated Audit Trails: Timestamped records for accountability and traceability.
- Customizable Forms & Workflows: Configured to your department's requirements.
- Dashboards & Monitoring: Real-time visualizations of operational data.
- Instant Reporting: Generate PDF and Excel reports on demand.

Getting Started:
Log in with the credentials above. If you face any issues, contact us at the details below.

Best regards,
E-Logbook Support Team
+91 9037382416
gothoslabs@gmail.com`;

  const featureRows = [
    ["Centralized Digital Entry", "Record and review clinical data from any device, anytime."],
    ["Automated Audit Trails", "Timestamped records support accountability and traceability."],
    ["Customizable Forms", "Workflows configured to your department's specific requirements."],
    ["Dashboards & Monitoring", "Structured dashboards and real-time data visualizations."],
    ["Instant Reporting", "Generate PDF and Excel reports on demand."],
  ].map(([title, desc], index, list) => {
    const border = index === list.length - 1 ? "" : "border-bottom:1px solid #e2e8f0;";
    return `<tr>
      <td style="padding:12px 0; ${border}">
        <p style="margin:0; font-family:Arial, Helvetica, sans-serif; font-size:14px; font-weight:bold; color:#0f172a;">${title}</p>
        <p style="margin:4px 0 0; font-family:Arial, Helvetica, sans-serif; font-size:13px; color:#64748b; line-height:1.5;">${desc}</p>
      </td>
    </tr>`;
  }).join("");

  const htmlTemplate = wrapEmail(
    "E-Logbook — Account Created",
    `<p style="margin:0; font-size:22px; font-weight:bold; color:#0f172a;">Welcome, ${html.fullName}</p>
     <p style="margin:8px 0 0; font-size:12px; letter-spacing:0.4px; text-transform:uppercase; color:#0f766e;">${roleDisplay}${html.deptDisplay}</p>
     <p style="margin:16px 0 0; font-size:15px; line-height:1.7; color:#475569;">Your E-Logbook account has been created. Use the credentials below to log in and start recording your clinical work.</p>

     <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 8px; background-color:#f0fdfa; border:1px solid #99f6e4;">
       <tr>
         <td style="padding:22px 24px;">
           <p style="margin:0 0 12px; font-family:Arial, Helvetica, sans-serif; font-size:11px; font-weight:bold; letter-spacing:1px; text-transform:uppercase; color:#0f766e;">Your login credentials</p>
           <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
             ${credentialRow("Role", `${roleDisplay}${html.deptDisplay}`)}
             ${credentialRow("Username", html.email)}
             ${credentialRow("Password", `<span style="font-family:Consolas, Courier, monospace; background-color:#ccfbf1; padding:4px 8px;">${html.password}</span>`)}
             ${credentialRow("App URL", `<a href="${html.appUrl}" style="color:#0f766e; text-decoration:none;">${html.appUrl}</a>`, true)}
           </table>
           <p style="margin:16px 0 0; font-family:Arial, Helvetica, sans-serif; font-size:12px; color:#64748b; line-height:1.6;">Please change your password on first login and do not share these credentials.</p>
         </td>
       </tr>
     </table>

     <p style="margin:24px 0 0; font-size:15px; line-height:1.7; color:#334155;">The E-Logbook replaces paper logbooks with a secure digital workflow for recording, reviewing, and reporting clinical work.</p>
     <p style="margin:24px 0 8px; font-size:12px; font-weight:bold; letter-spacing:0.8px; text-transform:uppercase; color:#0f172a;">What you can do</p>
     <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${featureRows}</table>

     <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 12px;">
       <tr>
         <td style="background-color:#0f766e;">
           <a href="${html.appUrl}" style="display:inline-block; padding:14px 28px; font-family:Arial, Helvetica, sans-serif; font-size:14px; font-weight:bold; color:#ffffff; text-decoration:none;">Log in to E-LogBook</a>
         </td>
       </tr>
     </table>`
  );

  await sendEmail(email, "Your E-LogBook Account Has Been Created", textTemplate, htmlTemplate);
};

export const sendHODApprovalRequestEmail = async (
  hodEmail: string,
  hodName: string,
  studentName: string,
  studentReg: string,
  departmentName: string
) => {
  const appUrl = process.env.APP_URL || "https://elogbookgothos.in";
  const html = { hodName: escapeHtml(hodName), studentName: escapeHtml(studentName), studentReg: escapeHtml(studentReg),
    departmentName: escapeHtml(departmentName), appUrl: escapeHtml(appUrl) };

  const textTemplate = `Dear ${hodName},

A new student, ${studentName} (${studentReg}), has registered for the ${departmentName} department and is awaiting your approval.

Please log in to the E-Logbook application to review their registration.

Application URL: ${appUrl}
Go to the "Student Access" tab to approve or deny the request.

Best regards,
E-Logbook Support Team`;

  const htmlTemplate = wrapEmail(
    "Pending Student Approval",
    `<p style="margin:0; font-size:22px; font-weight:bold; color:#0f172a;">Action Required: Pending Student Approval</p>
     <p style="margin:16px 0 0; font-size:15px; line-height:1.7; color:#475569;">Dear ${html.hodName},</p>
     <p style="margin:16px 0 0; font-size:15px; line-height:1.7; color:#475569;">A new student, <strong>${html.studentName}</strong> (Reg No: ${html.studentReg}), has registered for the ${html.departmentName} department and is awaiting your approval.</p>

     <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 12px;">
       <tr>
         <td style="background-color:#0f766e;">
           <a href="${html.appUrl}/student-access" style="display:inline-block; padding:14px 28px; font-family:Arial, Helvetica, sans-serif; font-size:14px; font-weight:bold; color:#ffffff; text-decoration:none;">Review Registration</a>
         </td>
       </tr>
     </table>
     <p style="margin:16px 0 0; font-size:15px; line-height:1.7; color:#475569;">Please log in and go to the "Student Access" tab in your portal to approve or deny the request.</p>`
  );

  await sendEmail(hodEmail, "Action Required: Pending Student Approval", textTemplate, htmlTemplate);
};

export const sendHODAppointmentEmail = async (email: string, fullName: string, departmentName: string) => {
  const appUrl = process.env.APP_URL || "https://elogbookgothos.in";
  const html = { fullName: escapeHtml(fullName), departmentName: escapeHtml(departmentName), appUrl: escapeHtml(appUrl) };
  const text = `Dear ${fullName},\n\nYour E-LogBook account has been assigned the Head of Department (HOD) role for ${departmentName}.\n\nPlease sign in with your existing account at ${appUrl}. You do not need a new password. Open your HOD portal to review department activity and pending student requests.\n\nIf you were not expecting this change, contact the E-LogBook Support Team.\n\nBest regards,\nE-LogBook Support Team`;
  const htmlBody = wrapEmail("You Have Been Appointed HOD in E-LogBook",
    `<p style="margin:0;font-size:22px;font-weight:bold;color:#0f172a;">Your account is now an HOD account</p>
     <p style="margin:16px 0 0;font-size:15px;line-height:1.7;color:#475569;">Dear ${html.fullName}, your E-LogBook account has been assigned the Head of Department (HOD) role for ${html.departmentName}.</p>
     <p style="margin:16px 0 0;font-size:15px;line-height:1.7;color:#475569;">Sign in with your existing account. You do not need a new password.</p>
     <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 12px;"><tr><td style="background-color:#0f766e;"><a href="${html.appUrl}" style="display:inline-block;padding:14px 28px;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:bold;color:#fff;text-decoration:none;">Open E-LogBook</a></td></tr></table>`);
  await sendEmail(email, "You Have Been Appointed HOD in E-LogBook", text, htmlBody);
};

export const sendStudentApprovalEmail = async (email: string, fullName: string, departmentName: string) => {
  const appUrl = process.env.APP_URL || "https://elogbookgothos.in";
  const html = { fullName: escapeHtml(fullName), departmentName: escapeHtml(departmentName), appUrl: escapeHtml(appUrl) };
  const text = `Dear ${fullName},\n\nYour E-LogBook account for ${departmentName} has been approved by your Head of Department.\n\nYou can now sign in at ${appUrl} with your existing account credentials.\n\nIf you have trouble signing in, contact the E-LogBook Support Team.\n\nBest regards,\nE-LogBook Support Team`;
  const htmlBody = wrapEmail("Your E-LogBook Account Has Been Approved",
    `<p style="margin:0;font-size:22px;font-weight:bold;color:#0f172a;">Your account has been approved</p>
     <p style="margin:16px 0 0;font-size:15px;line-height:1.7;color:#475569;">Dear ${html.fullName}, your E-LogBook account for ${html.departmentName} has been approved by your Head of Department.</p>
     <p style="margin:16px 0 0;font-size:15px;line-height:1.7;color:#475569;">You can now sign in with your existing account credentials.</p>
     <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 12px;"><tr><td style="background-color:#0f766e;"><a href="${html.appUrl}" style="display:inline-block;padding:14px 28px;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:bold;color:#fff;text-decoration:none;">Log in to E-LogBook</a></td></tr></table>`);
  await sendEmail(email, "Your E-LogBook Account Has Been Approved", text, htmlBody);
};

export interface SupportTicketEmailParams {
  referenceCode: string;
  category: string;
  name?: string | null;
  email?: string | null;
  /** Typed by a signed-out reporter. */
  phone?: string | null;
  message: string;
  pageUrl?: string | null;
  userAgent?: string | null;
  createdAt?: Date | string;
  userRole?: string | null;
  departmentName?: string | null;
}

export const sendSupportTicketEmail = async (ticket: SupportTicketEmailParams) => {
  const recipient = process.env.SUPPORT_ADMIN_EMAIL?.trim();
  if (!recipient) {
    throw new EmailDeliveryError("missing_configuration");
  }

  const categoryLabels: Record<string, string> = {
    login_issue: "Login / Account Issue",
    bug: "Bug / Defect",
    feature_request: "Feature Request",
    other: "Other",
  };
  const categoryLabel = categoryLabels[ticket.category] || ticket.category;
  const subject = `[E-Logbook Support] ${ticket.category}: ${ticket.referenceCode}`;

  const frontendUrl = (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/+$/, "");
  const adminSupportUrl = `${frontendUrl}/admin`;

  const safeRef = escapeHtml(ticket.referenceCode);
  const safeCat = escapeHtml(categoryLabel);
  const safeName = ticket.name ? escapeHtml(ticket.name) : "Not provided";
  const safePhone = ticket.phone ? escapeHtml(ticket.phone) : null;
  const safeEmail = ticket.email ? escapeHtml(ticket.email) : "Not provided";
  const safeUserRole = ticket.userRole ? escapeHtml(ticket.userRole) : null;
  const safeDept = ticket.departmentName ? escapeHtml(ticket.departmentName) : null;
  const safePageUrl = ticket.pageUrl ? escapeHtml(ticket.pageUrl) : "Not provided";
  const safeUserAgent = ticket.userAgent ? escapeHtml(ticket.userAgent) : "Not recorded";
  const dateStr = ticket.createdAt instanceof Date ? ticket.createdAt.toISOString() : (ticket.createdAt || new Date().toISOString());
  const safeDate = escapeHtml(dateStr);
  const safeMsg = escapeHtml(ticket.message);
  const safeAdminLink = escapeHtml(adminSupportUrl);

  const signedOutNote = "Signed out: name and contact were typed by the reporter and are not verified";
  const userInfoHtml = safeUserRole
    ? `Signed-in ${safeUserRole}${safeDept ? ` (${safeDept})` : ""}`
    : signedOutNote;

  const userInfoText = ticket.userRole
    ? `Signed-in ${ticket.userRole}${ticket.departmentName ? ` (${ticket.departmentName})` : ""}`
    : signedOutNote;

  const innerHtml = `
    <h2 style="margin:0 0 16px; font-size:18px; color:#0f172a;">New Support Ticket Received</h2>
    <p style="margin:0 0 20px; font-size:13px; color:#475569;">A user has submitted a support request through the E-Logbook platform.</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:20px; border-collapse:collapse;">
      ${credentialRow("Reference code", `<span style="font-family:monospace; font-size:15px; color:#0f766e; background:#f0fdf4; padding:2px 8px; border-radius:4px; border:1px solid #bbf7d0;">${safeRef}</span>`)}
      ${credentialRow("Category", safeCat)}
      ${credentialRow("Reported by", safeName)}
      ${credentialRow("Email", ticket.email ? `<a href="mailto:${safeEmail}" style="color:#0f766e; text-decoration:none;">${safeEmail}</a>` : "Not provided")}
      ${safePhone ? credentialRow("Phone", `<a href="tel:${safePhone.replace(/[^0-9+]/g, "")}" style="color:#0f766e; text-decoration:none;">${safePhone}</a>`) : ""}
      ${credentialRow("User account", userInfoHtml)}
      ${credentialRow("Page URL", ticket.pageUrl ? `<a href="${safePageUrl}" style="color:#0f766e; text-decoration:none;">${safePageUrl}</a>` : "Not provided")}
      ${credentialRow("User agent", `<span style="font-size:11px; color:#64748b; word-break:break-all;">${safeUserAgent}</span>`)}
      ${credentialRow("Submitted at", safeDate, true)}
    </table>
    <div style="margin:20px 0 8px; font-size:12px; font-weight:bold; text-transform:uppercase; letter-spacing:0.8px; color:#64748b;">Message</div>
    <div style="padding:16px; background-color:#f8fafc; border-radius:8px; border:1px solid #e2e8f0; font-size:14px; line-height:1.6; color:#1e293b; white-space:pre-wrap; word-break:break-word;">${safeMsg}</div>
    <div style="margin-top:28px; text-align:center;">
      <a href="${safeAdminLink}" style="display:inline-block; padding:12px 24px; background-color:#0f766e; color:#ffffff; text-decoration:none; border-radius:6px; font-weight:bold; font-size:14px;">Open Admin Support Portal &rarr;</a>
    </div>
  `;

  const text = `[E-Logbook Support Ticket]
Reference: ${ticket.referenceCode}
Category: ${categoryLabel}
Reported by: ${ticket.name || "Not provided"}
Email: ${ticket.email || "Not provided"}
${ticket.phone ? `Phone: ${ticket.phone}\n` : ""}User: ${userInfoText}
Page URL: ${ticket.pageUrl || "Not provided"}
User Agent: ${ticket.userAgent || "Not recorded"}
Submitted at: ${dateStr}

Message:
${ticket.message}

Admin Portal: ${adminSupportUrl}
`;

  const replyTo = ticket.email?.trim() || undefined;
  await sendEmail(recipient, subject, text, wrapEmail(`Support Ticket: ${safeRef}`, innerHtml), replyTo);
};
