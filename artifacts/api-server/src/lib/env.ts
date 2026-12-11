const secret = process.env.JWT_SECRET;
if (!secret) {
  throw new Error("Missing required environment variable: JWT_SECRET");
}
export const JWT_SECRET: string = secret;

const draftKeySecret = process.env.DRAFT_KEY_SECRET;
if (!draftKeySecret) {
  throw new Error("Missing required environment variable: DRAFT_KEY_SECRET");
}
if (draftKeySecret.length < 32) {
  throw new Error("DRAFT_KEY_SECRET must be at least 32 characters");
}
export const DRAFT_KEY_SECRET: string = draftKeySecret;

export const SUPPORT_ADMIN_EMAIL: string | undefined = process.env.SUPPORT_ADMIN_EMAIL?.trim() || undefined;
export const FRONTEND_URL: string = process.env.FRONTEND_URL?.trim() || "http://localhost:5173";
