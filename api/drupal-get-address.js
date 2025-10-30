// api/drupal-get-address.js
import { OAuth2Client } from "google-auth-library";

function getConfig() {
  const base = (process.env.DRUPAL_BASE_URL || "").replace(/\/$/, "");
  const adminUser = process.env.DRUPAL_ADMIN_USER || "";
  const adminPass = process.env.DRUPAL_ADMIN_PASS || "";
  const googleClientId = process.env.GOOGLE_CLIENT_ID || "";
  const addressField = (process.env.DRUPAL_ADDRESS_FIELD || "field_address_json").trim();

  const errors = [];
  if (!base) errors.push("DRUPAL_BASE_URL is not set");
  if (!adminUser || !adminPass) errors.push("DRUPAL_ADMIN_USER/DRUPAL_ADMIN_PASS not set");
  if (!googleClientId) errors.push("GOOGLE_CLIENT_ID not set");

  return {
    ok: errors.length === 0,
    errors,
    base,
    addressField,
    adminAuth: "Basic " + Buffer.from(`${adminUser}:${adminPass}`).toString("base64"),
    googleClientId,
  };
}

async function jsonapi(base, auth, path, opts = {}) {
  const res = await fetch(`${base}${path}`, {
    ...opts,
    headers: {
      Accept: "application/vnd.api+json",
      Authorization: auth,
      ...(opts.body ? { "Content-Type": "application/vnd.api+json" } : {}),
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error(`Drupal ${opts.method || "GET"} ${path} ${res.status}: ${text}`);
  return data;
}

function safeParse(value) {
  if (!value) return null;
  try { return JSON.parse(value); } catch { return null; }
}

/** GET saved address + UUID for the user indicated by Google idToken (or devEmail in dev) */
export default async function handler(req, res) {
  if (req.method === "GET") {
    const cfg = getConfig();
    return res.json({ ok: cfg.ok, errors: cfg.errors, ping: "drupal-get-address" });
  }
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "Method not allowed" });

  const cfg = getConfig();
  if (!cfg.ok) return res.status(500).json({ ok: false, error: cfg.errors.join("; ") });

  try {
    const { idToken, devEmail } = req.body || {};
    let email, name;

    if (process.env.NODE_ENV === "development" && devEmail && !idToken) {
      email = devEmail;
      name  = devEmail.split("@")[0] || "Dev User";
    } else {
      if (!idToken) return res.status(400).json({ ok: false, error: "Missing idToken" });
      const client = new OAuth2Client(cfg.googleClientId);
      const ticket = await client.verifyIdToken({ idToken, audience: cfg.googleClientId });
      const payload = ticket.getPayload();
      email = payload.email;
      name  = payload.name || email?.split("@")[0] || "Customer";
      if (!email) return res.status(400).json({ ok: false, error: "Google token missing email" });
    }

    // Fetch user (only need address field + name/mail)
    const enc = encodeURIComponent(email);
    const fields = `mail,name,${cfg.addressField}`;
    const data = await jsonapi(
      cfg.base,
      cfg.adminAuth,
      `/jsonapi/user/user?filter[mail]=${enc}&fields[user--user]=${fields}`
    );

    const user = data?.data?.[0];
    if (!user) {
      return res.json({ ok: true, found: false, email, name, uuid: null, address: null });
    }

    const uuid = user.id;
    const raw = user.attributes?.[cfg.addressField];

    // Handle both Text (plain, long) and Text (formatted, long)
    // plain: string; formatted: { value, format }
    let address = null;
    if (typeof raw === "string") {
      address = safeParse(raw);
    } else if (raw && typeof raw === "object" && typeof raw.value === "string") {
      address = safeParse(raw.value);
    }

    return res.json({
      ok: true,
      found: true,
      email,
      name,
      uuid,
      address: address || null
    });
  } catch (err) {
    console.error("drupal-get-address error", err);
    return res.status(500).json({ ok: false, error: String(err.message || err) });
  }
}
