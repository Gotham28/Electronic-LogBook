import { Router, type IRouter } from "express";
import reviewRouter from "./logbook-reviews.js";
import completionRouter from "./completion.js";
import healthRouter from "./health";
import studentRouter from "./student";
import professorRouter from "./professor";
import authRouter from "./auth";
import adminRouter from "./admin";
import superadminRouter from "./superadmin.js";
import announcementsRouter from "./announcements.js";
import departmentRouter from "./department";
import logsRouter from "./logs";
import assignmentsRouter from "./assignments.js";
import paymentsRouter from "./payments.js";
import paymentsWebhookRouter from "./payments-webhook.js";
import appraisalsRouter from "./appraisals.js";
import monthlyAssessmentsRouter from "./monthly-assessments.js";
import competencyAssessmentsRouter from "./competency-assessments.js";
import deanRouter from "./dean.js";
import profileRouter from "./profile.js";
import nameChangeNotificationsRouter from "./name-change-notifications.js";
import logbookSectionsRouter from "./logbook-sections.js";
import departmentConfigSettingsRouter from "./department-config-settings.js";
import supportRouter from "./support.js";
import departmentLabelsRouter from "./department-labels.js";
import psychiatryRouter from "./psychiatry.js";
import trainingRouter from "./training-book.js";
import demoRouter from "./demo.js";
import financeRouter from "./finance.js";
import pushRouter from "./push.js";

const router: IRouter = Router();

router.use(healthRouter);
router.use("/demo", demoRouter);
router.use("/completion", reviewRouter, completionRouter);
router.use("/auth", authRouter);
router.use("/profile", profileRouter);
router.use("/notifications/name-changes", nameChangeNotificationsRouter);
router.use("/admin/department/logbook-sections", logbookSectionsRouter);
router.use("/admin/department/labels", departmentLabelsRouter);
router.use("/admin/department/config/settings", departmentConfigSettingsRouter);
router.use("/admin", adminRouter);
router.use("/superadmin/finance", financeRouter);
router.use("/superadmin", superadminRouter);
router.use("/support", supportRouter);
router.use("/announcements", announcementsRouter);
router.use("/student", studentRouter);
router.use("/students", studentRouter);
router.use("/professors", professorRouter);
router.use("/departments", departmentRouter);
router.use("/logs", logsRouter);
router.use("/assignments", assignmentsRouter);
router.use("/psychiatry", psychiatryRouter);
router.use("/training-book", trainingRouter);
router.use("/appraisals", appraisalsRouter);
router.use("/monthly-assessments", monthlyAssessmentsRouter);
router.use("/competency-assessments", competencyAssessmentsRouter);
router.use("/dean", deanRouter);
router.use("/push", pushRouter);
// Mounted before paymentsRouter: paymentsRouter gates every route it owns behind
// requirePaymentToken (payments.ts:12), which the unauthenticated Razorpay webhook caller can
// never satisfy. Only POST /webhook is defined here, so every other /payments/* path falls
// through to paymentsRouter unchanged.
router.use("/payments", paymentsWebhookRouter);
router.use("/payments", paymentsRouter);

export default router;
