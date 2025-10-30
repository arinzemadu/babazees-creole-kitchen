// api/session.js
import express from "express";
import { OAuth2Client } from "google-auth-library";

const router = express.Router();
const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const isProd = process.env.NODE_ENV === "production";

function setSessionCookie(res, session) {
  const value = Buffer.from(JSON.stringify(session)).toString("base64url");
  res.cookie("session", value, {
    httpOnly: true,
    signed: true,
    sameSite: "lax",
    secure: isProd,
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    path: "/",
  });
}

// POST /api/session → verify token & set cookie
router.post("/", async (req, res) => {
  try {
    const { idToken } = req.body || {};
    if (!idToken) return res.status(400).json({ ok: false, error: "Missing idToken" });

    const ticket = await client.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();

    const session = {
      sub: payload.sub,
      email: payload.email,
      name: payload.name,
      picture: payload.picture,
    };

    setSessionCookie(res, session);
    res.json({ ok: true, user: session });
  } catch (e) {
    console.error("session login error", e);
    res.status(401).json({ ok: false, error: "Invalid Google token" });
  }
});

// GET /api/session → read cookie
router.get("/", (req, res) => {
  try {
    const raw = req.signedCookies?.session;
    if (!raw) return res.status(401).json({ ok: false });
    const user = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    res.json({ ok: true, user });
  } catch {
    res.status(401).json({ ok: false });
  }
});

// DELETE /api/session → logout
router.delete("/", (req, res) => {
  res.clearCookie("session", {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    path: "/",
  });
  res.json({ ok: true });
});

export default router;
