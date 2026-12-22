const axios = require("axios");
const config = require("../config");
const logger = require("../utils/logger");
const { ProviderError } = require("../utils/errors");

/**
 * Email sending. The delivery provider is selected by config.emailProvider:
 *   - "resend": Resend HTTPS API (needs RESEND_API_KEY and EMAIL_FROM)
 *   - "console": logs the message and sends nothing (local development only; it refuses to run in production)
 * In production a missing RESEND_API_KEY is a configuration error: nothing is sent and nothing is logged.
 * Tests replace this whole module with a fake.
 */

async function sendWithResend({ to, subject, text, html }) {
  if (!config.resendApiKey) {
    throw new ProviderError("Email is not configured: set RESEND_API_KEY (and EMAIL_FROM) to send sign-in links", "resend");
  }
  if (!config.emailFrom) {
    throw new ProviderError("RESEND_API_KEY and EMAIL_FROM must be set to send email", "resend");
  }
  try {
    const res = await axios.post(
      "https://api.resend.com/emails",
      { from: config.emailFrom, to: [to], subject, text, ...(html ? { html } : {}) },
      {
        headers: { Authorization: `Bearer ${config.resendApiKey}` },
        timeout: config.requestTimeout,
      },
    );
    return { id: res.data && res.data.id };
  } catch (err) {
    logger.error("Resend email failed", { error: err.message, status: err.response && err.response.status });
    throw new ProviderError("Failed to send email", "resend", err);
  }
}

async function sendWithConsole({ to, subject, text }) {
  // The console provider writes the sign-in link to the log: development only, never production.
  if (config.nodeEnv === "production") {
    throw new ProviderError("EMAIL_PROVIDER=console is not allowed in production: set RESEND_API_KEY and EMAIL_FROM", "email");
  }
  logger.info("Email (console provider, not sent)", { to, subject, text });
  return { id: "console" };
}

/**
 * @param {{to: string, subject: string, text: string, html?: string}} message
 * @returns {Promise<{id: string}>}
 */
async function sendEmail(message) {
  switch (config.emailProvider) {
    case "resend":
      return sendWithResend(message);
    case "console":
      return sendWithConsole(message);
    default:
      throw new ProviderError(`Unknown EMAIL_PROVIDER "${config.emailProvider}"`, "email");
  }
}

module.exports = { sendEmail };
