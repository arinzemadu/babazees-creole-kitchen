// api/drupal-sync-user.js
// FINAL — single default export (API handler) with helpers in-file.

import { OAuth2Client } from "google-auth-library";

/** Load and validate config from env */
function getConfig() {
  const rawBase = process.env.DRUPAL_BASE_URL || "";
  const base = rawBase.replace(/\/$/, "");
  const adminUser = process.env.DRUPAL_ADMIN_USER || "";
  const adminPass = process.env.DRUPAL_ADMIN_PASS || "";
  const googleClientId = process.env.GOOGLE_CLIENT_ID || "";
  const addressField = (process.env.DRUPAL_ADDRESS_FIELD || "").trim(); // e.g. field_address_json
  const roleUuid = (process.env.DRUPAL_ROLE_UUID || "").trim(); // optional

  const errors = [];
  if (!base) errors.push("DRUPAL_BASE_URL is not set");
  if (!adminUser || !adminPass) errors.push("DRUPAL_ADMIN_USER/DRUPAL_ADMIN_PASS not set");
  if (!googleClientId) errors.push("GOOGLE_CLIENT_ID not set");

  return {
    ok: errors.length === 0,
    errors,
    base,
    adminAuth: "Basic " + Buffer.from(`${adminUser}:${adminPass}`).toString("base64"),
    addressField,
    roleUuid,
    googleClientId,
  };
}

/** JSON:API fetch helper (throws with response text on non-2xx) */
async function jsonapi(base, auth, path, opts = {}) {
  const res = await fetch(`${base}${path}`, {
    ...opts,
    headers: {
      Accept: "application/vnd.api+json",
      ...(opts.body ? { "Content-Type": "application/vnd.api+json" } : {}),
      Authorization: auth,
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error(`Drupal ${opts.method || "GET"} ${path} ${res.status}: ${text}`);
  return data;
}

/** Find a Drupal user by email; returns JSON:API resource or null */
async function findUserByEmail(base, auth, email) {
  const enc = encodeURIComponent(email);
  const data = await jsonapi(
    base,
    auth,
    `/jsonapi/user/user?filter[mail]=${enc}&fields[user--user]=mail,name`
  );
  return data?.data?.[0] || null;
}

/**
 * Patch a Drupal user with address, handling both plain text and formatted text fields.
 * Tries plain string first, then retries with { value, format } on 422.
 */
async function patchUserWithAddress(base, auth, userId, baseAttrs, addrString, addrFormatted, roleUuid) {
  // Attempt 1: plain string
  try {
    const body1 = {
      data: {
        type: "user--user",
        id: userId,
        attributes: { ...baseAttrs, ...(addrString || {}) },
        ...(roleUuid
          ? { relationships: { roles: { data: [{ type: "user_role--user_role", id: roleUuid }] } } }
          : {}),
      },
    };
    return await jsonapi(base, auth, `/jsonapi/user/user/${userId}`, {
      method: "PATCH",
      body: JSON.stringify(body1),
    });
  } catch (e) {
    const es = String(e);
    // Attempt 2: formatted text (if field type requires it)
    if (addrFormatted && (es.includes(" 422 ") || es.toLowerCase().includes("unprocessable"))) {
      const body2 = {
        data: {
          type: "user--user",
          id: userId,
          attributes: { ...baseAttrs, ...addrFormatted },
          ...(roleUuid
            ? { relationships: { roles: { data: [{ type: "user_role--user_role", id: roleUuid }] } } }
            : {}),
        },
      };
      return await jsonapi(base, auth, `/jsonapi/user/user/${userId}`, {
        method: "PATCH",
        body: JSON.stringify(body2),
      });
    }
    throw e;
  }
}

/** DEFAULT EXPORT — the API route handler */
export default async function handler(req, res) {
  if (req.method === "GET") {
    const cfg = getConfig();
    return res.json({ ok: cfg.ok, errors: cfg.errors, ping: "drupal-sync-user" });
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const cfg = getConfig();
  if (!cfg.ok) return res.status(500).json({ ok: false, error: cfg.errors.join("; ") });

  try {
    const { idToken, address } = req.body || {};
    if (!idToken) return res.status(400).json({ ok: false, error: "Missing idToken" });

    // Verify Google ID token
    const client = new OAuth2Client(cfg.googleClientId);
    const ticket = await client.verifyIdToken({ idToken, audience: cfg.googleClientId });
    const payload = ticket.getPayload();

    const email = payload.email;
    const name = payload.name || email?.split("@")[0] || "Customer";
    if (!email) return res.status(400).json({ ok: false, error: "Google token missing email" });

    // Base attributes (safe for both create & update)
    const attrs = { name, mail: email, status: true };

    // Prepare address in both shapes; we'll try plain first, then formatted
    let addrString = null;
    let addrFormatted = null;
    if (cfg.addressField) {
      const json = JSON.stringify(address || {});
      addrString = { [cfg.addressField]: json }; // Text (plain, long)
      addrFormatted = { [cfg.addressField]: { value: json, format: "plain_text" } }; // Text (formatted, long)
    }

    const existing = await findUserByEmail(cfg.base, cfg.adminAuth, email);

    if (!existing) {
      // Create user (avoid address field on the initial POST to dodge type mismatches)
      const created = await jsonapi(cfg.base, cfg.adminAuth, "/jsonapi/user/user", {
        method: "POST",
        body: JSON.stringify({
          data: {
            type: "user--user",
            attributes: attrs,
            ...(cfg.roleUuid
              ? { relationships: { roles: { data: [{ type: "user_role--user_role", id: cfg.roleUuid }] } } }
              : {}),
          },
        }),
      });

      const uuid = created?.data?.id;

      // Immediately patch address (if configured), tolerant of field type
      if (cfg.addressField && uuid) {
        try {
          await patchUserWithAddress(
            cfg.base,
            cfg.adminAuth,
            uuid,
            {}, // no need to resend name/mail
            addrString,
            addrFormatted,
            cfg.roleUuid
          );
        } catch (e) {
          console.warn("Address patch after create failed:", e);
        }
      }

      return res.json({
        ok: true,
        action: "created",
        uuid,
        user: created.data,
      });
    } else {
      // Update existing user (includes address via helper)
      const updated = await patchUserWithAddress(
        cfg.base,
        cfg.adminAuth,
        existing.id,
        attrs,        // keep name/mail/status fresh
        addrString,
        addrFormatted,
        cfg.roleUuid
      );

      return res.json({
        ok: true,
        action: "updated",
        uuid: updated?.data?.id || existing.id,
        user: updated.data || existing,
      });
    }
  } catch (err) {
    console.error("drupal-sync-user error", err);
    return res.status(500).json({ ok: false, error: String(err.message || err) });
  }
}
