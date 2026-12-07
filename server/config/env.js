import dotenv from "dotenv";
dotenv.config();

function parseCorsOrigin(rawOrigin) {
  if (!rawOrigin || rawOrigin.trim() === "*") return "*";
  const origins = rawOrigin
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  return origins.length === 1 ? origins[0] : origins;
}

export const ENV = {
  PORT: process.env.PORT || 3001,
  NODE_ENV: process.env.NODE_ENV || "development",
  SUPABASE_URL: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  SUPABASE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY,
  JWT_SECRET: process.env.JWT_SECRET || "watchparty-dev-secret-key-change-in-prod-2026",
  JWT_EXPIRY: process.env.JWT_EXPIRY || "7d",
  CORS_ORIGIN: parseCorsOrigin(process.env.CORS_ORIGIN),
};

// Simple configuration sanity check
if (!ENV.SUPABASE_URL || !ENV.SUPABASE_KEY) {
  console.warn("[Config Warning] SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing from environment variables.");
} else if (!ENV.SUPABASE_SERVICE_ROLE_KEY) {
  console.warn("[Config Warning] SUPABASE_SERVICE_ROLE_KEY is not set; falling back to anon key. Set SUPABASE_SERVICE_ROLE_KEY to enforce strict RLS.");
}
