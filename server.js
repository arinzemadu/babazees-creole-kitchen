// server.js
import express from "express";
import cookieParser from "cookie-parser";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import helmet from "helmet";

import verifyToken from "./api/verify-token.js";
import createOrder from "./api/create-order.js";
import captureOrder from "./api/capture-order.js";
import drupalSyncUser from "./api/drupal-sync-user.js";
import sessionRouter from "./api/session.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, ".env") });

console.log("ENV check:", {
  DRUPAL_BASE_URL: process.env.DRUPAL_BASE_URL || "(missing)",
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID ? "set" : "(missing)",
  PAYPAL_ENV: process.env.PAYPAL_ENV || "(missing)"
});

const app = express();

app.use((req, res, next) => {
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  res.setHeader("Cross-Origin-Embedder-Policy", "unsafe-none");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin"); // ← make sure it’s not same-origin
  next();
});


// 1) Relax COOP/COEP **before** any other middleware so static files get these headers
app.use((req, res, next) => {
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  res.setHeader("Cross-Origin-Embedder-Policy", "unsafe-none");
  // optional, sometimes helps with 3p iframes
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  next();
});

// 2) Helmet configured to NOT override the above with strict defaults
app.use(helmet({
  crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
  crossOriginEmbedderPolicy: false,
  contentSecurityPolicy: false, // keep off during dev if you saw TrustedScript errors
}));

// 3) Normal middleware
app.use(express.json());
app.use(cookieParser(process.env.COOKIE_SECRET || "dev-cookie-secret"));
app.use(express.static(path.join(__dirname, "public")));

// 4) API routes
app.use("/api/session", sessionRouter); // optional persistence
app.post("/api/verify-token", verifyToken);
app.post("/api/create-order", createOrder);
app.post("/api/capture-order", captureOrder);
app.get("/api/drupal-sync-user", drupalSyncUser);
app.post("/api/drupal-sync-user", drupalSyncUser);

// 5) Catch-all for SPA (GET only)
app.use((req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  if (req.method !== "GET") return next();
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`✅ Server running at http://localhost:${PORT}`);
});
