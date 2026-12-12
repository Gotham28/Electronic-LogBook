import { Router } from "express";
import { createHmac, randomInt } from "node:crypto";
import { z } from "zod";
import { db, usersTable, studentsTable, departmentsTable, collegesTable, registrationOtpsTable, passwordResetsTable, paymentsTable } from "@workspace/db";
import { eq, and, desc, gt, lt, sql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { sendOtpEmail, sendPasswordResetEmail } from "../lib/mailer.js";
import { requireAuth } from "../middlewares/auth.js";
import { testRoles, testRoster, type TestLogin } from "../lib/test-role-session.js";
import { DRAFT_KEY_SECRET, JWT_SECRET } from "../lib/env.js";
import { IMPERSONATION_ABSOLUTE_CAP_SECONDS, IMPERSONATION_TOKEN_LIFETIME, SESSION_ABSOLUTE_CAP_SECONDS,
  SESSION_COOKIE_MAX_AGE_MS, SESSION_TOKEN_LIFETIME } from "../lib/session-tokens.js";
import { dateSchema, emailSchema, idSchema, nameSchema, passwordSchema, validate } from "../lib/validation.js";

const router = Router();
const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/" };

// Registered before the per-IP throttle below: every active tab renews periodically, and on a
// shared ward IP those renewals must not use up the login attempt budget.
router.post("/refresh", requireAuth, async (req, res) => {
  const user = req.user!;
  const claims = req.tokenClaims;
  if (!claims) { res.status(401).json({ message: "Invalid session" }); return; }
  const origIat = Number.isSafeInteger(claims.origIat) ? claims.origIat! : claims.iat;
  const age = Math.floor(Date.now() / 1000) - origIat;

  if (claims.impersonatedBy !== undefined) {
    if (age > IMPERSONATION_ABSOLUTE_CAP_SECONDS) {
      res.status(401).json({ message: "Session limit reached. Please sign in again." }); return;
    }
    const [admin] = await db.select({ role: usersTable.role, status: usersTable.status, sessionVersion: usersTable.sessionVersion })
      .from(usersTable).where(eq(usersTable.id, claims.impersonatedBy)).limit(1);
    const [dept] = user.departmentId
      ? await db.select({ isTest: departmentsTable.isTest }).from(departmentsTable).where(eq(departmentsTable.id, user.departmentId)).limit(1)
      : [];
    if (!admin || admin.role !== "admin" || admin.status !== "approved" || !dept?.isTest
      || (claims.impersonatorSessionVersion !== undefined && claims.impersonatorSessionVersion !== admin.sessionVersion)) {
      res.status(401).json({ message: "Session is no longer active. Please sign in again." }); return;
    }
    // Never set the cookie here: it would replace the impersonating admin's own session in this browser.
    const token = jwt.sign({ id: user.id, sessionVersion: user.sessionVersion, impersonatedBy: claims.impersonatedBy,
      impersonatorSessionVersion: admin.sessionVersion, origIat }, JWT_SECRET, { algorithm: "HS256", expiresIn: IMPERSONATION_TOKEN_LIFETIME });
    res.json({ token });
    return;
  }

  if (age > SESSION_ABSOLUTE_CAP_SECONDS) {
    res.status(401).json({ message: "Session limit reached. Please sign in again." }); return;
  }
  const token = jwt.sign({ id: user.id, sessionVersion: user.sessionVersion, origIat, testLogin: claims.testLogin },
    JWT_SECRET, { algorithm: "HS256", expiresIn: SESSION_TOKEN_LIFETIME });
  res.cookie("token", token, { ...cookieOptions, maxAge: SESSION_COOKIE_MAX_AGE_MS });
  res.json({ token });
});

// Bounded per-process throttling supplements single-use, attempt-limited database codes.
// Multi-instance deployments must also rate-limit at their shared gateway.
// req.ip is the resolved client IP, not the shared load-balancer address, now that
// app.ts sets trust proxy to exactly one hop (SEC-12) - each attacker gets their own
// bucket instead of every caller sharing one.
const attempts = new Map<string, { count: number; expires: number }>();
router.use((req, res, next) => {
  if (req.method !== "POST") { next(); return; }
  const now = Date.now();
  for (const [key, value] of attempts) if (value.expires <= now) attempts.delete(key);
  const key = req.ip || "unknown";
  const entry = attempts.get(key);
  if ((!entry && attempts.size >= 5000) || (entry && entry.count >= 100)) {
    res.setHeader("Retry-After", "900");
    res.status(429).json({ message: "Too many authentication attempts. Try again later." }); return;
  }
  attempts.set(key, { count: (entry?.count || 0) + 1, expires: entry?.expires || now + 900000 });
  next();
});

// Per-account failed-login counter, independent of the IP throttle above. That throttle
// stops one IP hammering any account; it does nothing against an attacker spread across
// many IPs guessing passwords for one targeted account. Same bounded-per-process caveat
// as the IP throttle - multi-instance deployments must also rate-limit at their shared
// gateway. Checked and incremented only inside POST /login, keyed on the submitted
// username so it cannot lock out a different account.
const loginFailures = new Map<string, { count: number; expires: number }>();
const MAX_LOGIN_FAILURES = 10;
const LOGIN_FAILURE_WINDOW_MS = 900000;

const emailBody = z.object({ email: emailSchema }).strict();
const verifyBody = z.object({ email: emailSchema, otp: z.string().regex(/^\d{6}$/) }).strict();

function proofMatches(token: unknown, purpose: string, email: string, id: number): boolean {
  try {
    if (typeof token !== "string") return false;
    const payload = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] }) as jwt.JwtPayload;
    return payload.purpose === purpose && payload.email === email && payload.otpId === id;
  } catch { return false; }
}

for (const flow of [
  { send: "/send-otp", verify: "/verify-otp", table: registrationOtpsTable, purpose: "registration", mail: sendOtpEmail },
  { send: "/forgot-password", verify: "/verify-reset-otp", table: passwordResetsTable, purpose: "password-reset", mail: sendPasswordResetEmail },
] as const) {
  router.post(flow.send, validate(emailBody), async (req, res) => {
    const { email } = req.body;
    const [account] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.email, email)).limit(1);
    const eligible = flow.purpose === "registration" ? !account : !!account;
    const message = "If this email is eligible, a verification code has been sent.";
    if (!eligible) { res.json({ message }); return; }
    const otp = randomInt(100000, 1000000).toString();
    const otpHash = await bcrypt.hash(otp, 10);
    const issued = await db.transaction(async (tx) => {
      // Serialize issuance for this email across API instances; concurrent sends cannot reset attempts.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${flow.purpose + ":" + email}))`);
      const [recent] = await tx.select().from(flow.table).where(eq(flow.table.email, email)).orderBy(desc(flow.table.createdAt)).limit(1);
      if (recent && Date.now() - recent.createdAt.getTime() < 60000) return false;
      await tx.delete(flow.table).where(eq(flow.table.email, email));
      await tx.insert(flow.table).values({ email, otpHash, expiresAt: new Date(Date.now() + 600000) });
      return true;
    });
    if (!issued) { res.status(429).json({ message: "Please wait 60 seconds before requesting another code" }); return; }
    try {
      await flow.mail(email, otp);
    } catch (error: unknown) {
      await db.delete(flow.table).where(and(eq(flow.table.email, email), eq(flow.table.otpHash, otpHash)));
      const status = error instanceof Error && /^\d{3}$/.test(error.message) ? Number(error.message) : undefined;
      req.log.error({ purpose: flow.purpose, ...(status ? { status } : {}) }, "Verification email failed");
      res.status(503).json({ message: "We couldn't send the verification code right now. Please try again in a few minutes." });
      return;
    }
    res.json({ message });
  });

  router.post(flow.verify, validate(verifyBody), async (req, res) => {
    const { email, otp } = req.body;
    const [latest] = await db.select().from(flow.table).where(eq(flow.table.email, email)).orderBy(desc(flow.table.createdAt)).limit(1);
    if (!latest) { res.status(400).json({ message: "Invalid or expired code" }); return; }
    const [record] = await db.update(flow.table).set({ attempts: sql`${flow.table.attempts} + 1` })
      .where(and(eq(flow.table.id, latest.id), eq(flow.table.verified, false), gt(flow.table.expiresAt, new Date()), lt(flow.table.attempts, 5))).returning();
    if (!record || !(await bcrypt.compare(otp, record.otpHash))) {
      res.status(400).json({ message: "Invalid or expired code" }); return;
    }
    const [verified] = await db.update(flow.table).set({ verified: true })
      .where(and(eq(flow.table.id, record.id), eq(flow.table.verified, false))).returning();
    if (!verified) { res.status(400).json({ message: "Code has already been used" }); return; }
    const verificationToken = jwt.sign({ purpose: flow.purpose, email, otpId: record.id }, JWT_SECRET, { expiresIn: "10m" });
    res.json({ message: "Email verified", verificationToken });
  });
}

const registrationBody = z.object({ fullName: nameSchema, email: emailSchema, password: passwordSchema,
  registrationNumber: z.string().trim().max(100).optional().nullable().transform((value) => value === "" ? null : value), batch: z.string().trim().min(1).max(40), dateOfJoining: dateSchema,
  kuhsId: nameSchema, departmentId: idSchema, verificationToken: z.string().min(1).max(2048) }).strict();

router.post("/register", validate(registrationBody), async (req, res) => {
  const body = req.body as z.infer<typeof registrationBody>;
  const [department] = await db.select({ 
    id: departmentsTable.id, 
    name: departmentsTable.name,
    collegeId: departmentsTable.collegeId,
  }).from(departmentsTable)
    .innerJoin(usersTable, and(eq(usersTable.departmentId, departmentsTable.id), eq(usersTable.role, "hod"), eq(usersTable.status, "approved")))
    .where(and(eq(departmentsTable.id, body.departmentId), eq(departmentsTable.isTest, false))).limit(1);
  if (!department?.collegeId) { res.status(400).json({ message: "Choose an available department" }); return; }
  const [college] = await db.select({ acceptingRegistrations: collegesTable.acceptingRegistrations }).from(collegesTable)
    .where(and(eq(collegesTable.id, department.collegeId), eq(collegesTable.acceptingRegistrations, true))).limit(1);
  if (!college) { res.status(400).json({ message: "Choose an available department" }); return; }
  const [code] = await db.select().from(registrationOtpsTable).where(and(eq(registrationOtpsTable.email, body.email),
    eq(registrationOtpsTable.verified, true), gt(registrationOtpsTable.expiresAt, new Date()))).orderBy(desc(registrationOtpsTable.createdAt)).limit(1);
  if (!code || !proofMatches(body.verificationToken, "registration", body.email, code.id)) {
    res.status(400).json({ message: "Please verify your email before registering" }); return;
  }
  const passwordHash = await bcrypt.hash(body.password, 12);
  const createdUserId = await db.transaction(async (tx) => {
    const [consumed] = await tx.delete(registrationOtpsTable).where(and(eq(registrationOtpsTable.id, code.id),
      eq(registrationOtpsTable.verified, true), gt(registrationOtpsTable.expiresAt, new Date()))).returning();
    if (!consumed) return null;
    const [user] = await tx.insert(usersTable).values({ fullName: body.fullName, email: body.email, passwordHash,
      role: "student", status: "pending", departmentId: department.id }).returning({ id: usersTable.id });
    await tx.insert(studentsTable).values({ userId: user.id, registrationNumber: body.registrationNumber, batch: body.batch,
      dateOfJoining: body.dateOfJoining, kuhsId: body.kuhsId, specialty: department.name });
    return user.id;
  });
  if (!createdUserId) { res.status(409).json({ message: "Verification has already been used" }); return; }
  const paymentToken = jwt.sign({ id: createdUserId, scope: "payment" }, JWT_SECRET, { expiresIn: "30m" });
  res.status(201).json({ message: "Registration successful. Pending your department HOD's approval.", paymentToken });
});

export async function sessionProfile(id: number) {
  const [row] = await db.select({ id: usersTable.id, name: usersTable.fullName, role: usersTable.role,
    departmentId: usersTable.departmentId, departmentName: departmentsTable.name, collegeId: collegesTable.id,
    collegeName: collegesTable.name, studentProfileId: studentsTable.id, accessExpiresAt: usersTable.accessExpiresAt })
    .from(usersTable).leftJoin(departmentsTable, eq(usersTable.departmentId, departmentsTable.id))
    .leftJoin(collegesTable, eq(collegesTable.id, departmentsTable.collegeId))
    .leftJoin(studentsTable, eq(studentsTable.userId, usersTable.id)).where(eq(usersTable.id, id)).limit(1);
  return row;
}

router.post("/login", validate(z.object({ username: z.string().trim().min(1).max(254), password: z.string().min(1).max(72) }).strict()), async (req, res) => {
  const { username, password } = req.body;
  const accountKey = username.trim().toLowerCase();
  const now = Date.now();
  for (const [key, value] of loginFailures) if (value.expires <= now) loginFailures.delete(key);
  const failureEntry = loginFailures.get(accountKey);
  if (failureEntry && failureEntry.count >= MAX_LOGIN_FAILURES) {
    res.setHeader("Retry-After", "900");
    res.status(429).json({ message: "Too many failed attempts for this account. Try again later." });
    return;
  }

  let user = (await db.select().from(usersTable).where(eq(usersTable.email, username.toLowerCase())).limit(1))[0];
  if (!user) {
    const [student] = await db.select({ user: usersTable }).from(studentsTable).innerJoin(usersTable, eq(studentsTable.userId, usersTable.id))
      .where(eq(studentsTable.registrationNumber, username)).limit(1);
    user = student?.user;
  }
  if (!user?.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
    loginFailures.set(accountKey, { count: (failureEntry?.count || 0) + 1, expires: failureEntry?.expires || now + LOGIN_FAILURE_WINDOW_MS });
    res.status(401).json({ message: "Invalid credentials" });
    return;
  }
  loginFailures.delete(accountKey);
  if (user.role === "student" && user.status === "pending") {
    const [student] = await db.select({ adminProvisioned: studentsTable.adminProvisioned }).from(studentsTable)
      .where(eq(studentsTable.userId, user.id)).limit(1);
    if (student?.adminProvisioned) {
      res.status(403).json({ message: "Your account is awaiting department HOD approval" });
      return;
    }
    const [paid] = await db.select({ id: paymentsTable.id }).from(paymentsTable)
      .where(and(eq(paymentsTable.userId, user.id), eq(paymentsTable.status, "paid"))).limit(1);
    if (!paid) {
      const paymentToken = jwt.sign({ id: user.id, scope: "payment" }, JWT_SECRET, { expiresIn: "30m" });
      res.status(402).json({ message: "Payment is required before your account can be approved.", paymentToken });
      return;
    }
  }
  if (user.status !== "approved") { res.status(403).json({ message: "Your account is pending approval or is inactive" }); return; }
  if (["student", "professor", "hod"].includes(user.role) && !user.departmentId) {
    res.status(403).json({ message: "Your account needs a department assignment" }); return;
  }
  const roster = user.role === "hod" && user.departmentId ? await testRoster(user.departmentId) : null;
  const testLogin: TestLogin | undefined = roster && roster.members.hod.id === user.id &&
    roster.members.hod.sessionVersion === user.sessionVersion
    ? { hodId: user.id, hodVersion: user.sessionVersion, mirrorId: user.departmentId!, sourceId: roster.sourceId, role: "hod" }
    : undefined;
  const token = jwt.sign({ id: user.id, sessionVersion: user.sessionVersion, testLogin, origIat: Math.floor(Date.now() / 1000) },
    JWT_SECRET, { expiresIn: SESSION_TOKEN_LIFETIME });
  res.cookie("token", token, { ...cookieOptions, maxAge: SESSION_COOKIE_MAX_AGE_MS });
  res.json({ ...await sessionProfile(user.id), token, testRoles: testLogin && roster?.available });
});

router.get("/me", requireAuth, async (req, res) => {
  res.json({ ...await sessionProfile(req.user!.id), impersonated: req.tokenClaims?.impersonatedBy !== undefined,
    testRoles: req.testRoster?.available });
});

router.post("/test-role", requireAuth, validate(z.object({ role: z.enum(testRoles) }).strict()), async (req, res) => {
  const claims = req.tokenClaims;
  const roster = req.testRoster;
  if (!claims?.testLogin || !roster) {
    res.status(403).json({ message: "Sign in with the default Test HOD account to switch roles." });
    return;
  }
  const role = req.body.role as TestLogin["role"];
  const account = roster.members[role];
  if (!account) {
    res.status(404).json({ message: "This default test account is missing." });
    return;
  }
  if (!roster.available.includes(role)) {
    res.status(403).json({ message: "This test role is inactive or incomplete." });
    return;
  }
  const profile = await sessionProfile(account.id);
  if (!profile || profile.departmentId !== claims.testLogin.mirrorId || profile.role !== role ||
      profile.studentProfileId !== account.studentProfileId) {
    res.status(403).json({ message: "The test roster changed. Please sign in again." });
    return;
  }
  // Switching is not a renewal. Keep the current expiry and the first login time.
  const origIat = claims.origIat ?? claims.iat;
  const exp = Math.min(claims.exp, origIat + SESSION_ABSOLUTE_CAP_SECONDS);
  const remaining = exp * 1000 - Date.now();
  if (remaining <= 0) {
    res.status(401).json({ message: "Session limit reached. Please sign in again." });
    return;
  }
  const token = jwt.sign({ id: account.id, sessionVersion: account.sessionVersion, origIat, exp,
    testLogin: { ...claims.testLogin, role } }, JWT_SECRET, { algorithm: "HS256" });
  res.cookie("token", token, { ...cookieOptions, maxAge: remaining });
  res.json({ ...profile, token, testRoles: roster.available });
});

router.get("/draft-key", requireAuth, (req, res) => {
  if (req.user!.role !== "student" || req.tokenClaims?.impersonatedBy !== undefined || req.testRoster) {
    res.status(403).json({ message: "Forbidden" });
    return;
  }
  const key = createHmac("sha256", DRAFT_KEY_SECRET)
    .update("elogbook-draft-key:v1:" + req.user!.id)
    .digest("base64url");
  res.json({ version: 1, key });
});
// Bumps sessionVersion (same mechanism as change-password below and admin.ts's
// deactivate/reactivate), so a token captured before logout is rejected by requireAuth's
// account.sessionVersion check (middlewares/auth.ts:51) rather than staying valid for the
// rest of its 1-day expiry.
router.post("/logout", requireAuth, async (req, res) => {
  // Revoke all views granted by this HOD login without logging out independent test students.
  const loginId = req.tokenClaims?.testLogin?.hodId ?? req.user!.id;
  await db.update(usersTable).set({ sessionVersion: sql`${usersTable.sessionVersion} + 1` }).where(eq(usersTable.id, loginId));
  res.clearCookie("token", cookieOptions);
  res.json({ message: "Logged out" });
});

router.post("/reset-password", validate(z.object({ email: emailSchema, newPassword: passwordSchema,
  verificationToken: z.string().min(1).max(2048) }).strict()), async (req, res) => {
  const { email, newPassword, verificationToken } = req.body;
  const [code] = await db.select().from(passwordResetsTable).where(and(eq(passwordResetsTable.email, email),
    eq(passwordResetsTable.verified, true), gt(passwordResetsTable.expiresAt, new Date()))).orderBy(desc(passwordResetsTable.createdAt)).limit(1);
  if (!code || !proofMatches(verificationToken, "password-reset", email, code.id)) {
    res.status(400).json({ message: "Please verify your reset code" }); return;
  }
  const passwordHash = await bcrypt.hash(newPassword, 12);
  const changed = await db.transaction(async (tx) => {
    const [consumed] = await tx.delete(passwordResetsTable).where(and(eq(passwordResetsTable.id, code.id),
      eq(passwordResetsTable.verified, true), gt(passwordResetsTable.expiresAt, new Date()))).returning();
    if (!consumed) return false;
    await tx.update(usersTable).set({ passwordHash, sessionVersion: sql`${usersTable.sessionVersion} + 1` }).where(eq(usersTable.email, email));
    return true;
  });
  if (!changed) { res.status(409).json({ message: "Verification has already been used" }); return; }
  res.json({ message: "Password reset. Please sign in again." });
});

router.post("/change-password", requireAuth, validate(z.object({ currentPassword: z.string().min(1).max(72), newPassword: passwordSchema }).strict()), async (req, res) => {
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.user!.id)).limit(1);
  if (!user?.passwordHash || !(await bcrypt.compare(req.body.currentPassword, user.passwordHash))) {
    res.status(400).json({ message: "Current password is incorrect" }); return;
  }
  const passwordHash = await bcrypt.hash(req.body.newPassword, 12);
  await db.update(usersTable).set({ passwordHash, sessionVersion: sql`${usersTable.sessionVersion} + 1` }).where(eq(usersTable.id, user.id));
  res.clearCookie("token", cookieOptions);
  res.json({ message: "Password changed. Please sign in again." });
});

export default router;
