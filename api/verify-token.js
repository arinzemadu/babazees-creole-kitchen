import { OAuth2Client } from 'google-auth-library';

const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const { idToken } = req.body || {};
    if (!idToken) return res.status(400).json({ error: 'Missing idToken' });

    const ticket = await client.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_CLIENT_ID
    });
    const payload = ticket.getPayload();
    res.status(200).json({
      ok: true,
      user: { name: payload.name, email: payload.email, picture: payload.picture, sub: payload.sub }
    });
  } catch (e) {
    console.error('verify-token error', e);
    res.status(401).json({ ok: false, error: 'Invalid token' });
  }
}
