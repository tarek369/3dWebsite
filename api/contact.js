/* Role: Contact form endpoint (Vercel Function). Emails each enquiry through the studio's own Zoho mailbox.
   It answers { ok: true } only after Zoho has accepted the message.

   Environment variables, set in the Vercel project and never in the repository:
   - ZOHO_SMTP_USER : login of the sending mailbox, e.g. contact@3dxenon.com. It is also the From
                      address, because Zoho refuses a From that is not the login or its alias
   - ZOHO_SMTP_PASS : app-specific password for that mailbox
   - ZOHO_SMTP_HOST : outgoing server shown in Zoho Mail settings, e.g. smtppro.zoho.eu
   - CONTACT_TO     : optional inbox for enquiries, contact@3dxenon.com by default. It must exist: Zoho can
                      accept a message for a missing address and bounce it later */
const nodemailer = require('nodemailer');

const LIMITS = { name: 100, email: 254, phone: 40, message: 5000 };
const MIN_FILL_MS = 3000;

function readFields(body) {
  const fields = {};
  for (const [key, max] of Object.entries(LIMITS)) {
    const value = body[key] === undefined ? '' : body[key];
    if (typeof value !== 'string' || value.length > max) return null;
    fields[key] = value.trim();
  }
  if (!fields.name || !fields.message) return null;
  if (!/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(fields.email)) return null;
  // Single-line fields must stay on one line
  if (/[\r\n]/.test(fields.name + fields.phone)) return null;
  return fields;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method' });
  }

  // Requiring JSON means another website cannot post here from a visitor's browser without a CORS preflight
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    return res.status(415).json({ ok: false, error: 'type' });
  }

  let body;
  try {
    body = req.body; // Vercel parses on access and throws on malformed JSON
  } catch {
    body = null;
  }
  const fields = body && typeof body === 'object' ? readFields(body) : null;
  if (!fields) return res.status(400).json({ ok: false, error: 'invalid' });

  // Spam checks. A caught sender gets an error, never a false "sent"
  if (body.company_url || !(body.elapsed >= MIN_FILL_MS)) {
    return res.status(400).json({ ok: false, error: 'rejected' });
  }

  const { ZOHO_SMTP_HOST: host, ZOHO_SMTP_USER: user, ZOHO_SMTP_PASS: pass } = process.env;
  if (!host || !user || !pass) {
    console.error('Contact form: ZOHO_SMTP_HOST, ZOHO_SMTP_USER or ZOHO_SMTP_PASS is not set');
    return res.status(503).json({ ok: false, error: 'unavailable' });
  }

  try {
    const transport = nodemailer.createTransport({
      host,
      port: 465,
      secure: true,
      auth: { user, pass },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000
    });
    await transport.sendMail({
      from: { name: '3DXENON website', address: user },
      to: process.env.CONTACT_TO || 'contact@3dxenon.com',
      replyTo: { name: fields.name, address: fields.email },
      subject: `Website enquiry from ${fields.name}`,
      text: `Name: ${fields.name}\nEmail: ${fields.email}\nPhone: ${fields.phone || '-'}\n\n${fields.message}\n`
    });
    return res.status(200).json({ ok: true });
  } catch (error) {
    // Log the cause without the visitor's details
    console.error('Contact form: send failed', error.code, error.responseCode);
    return res.status(502).json({ ok: false, error: 'send' });
  }
};
