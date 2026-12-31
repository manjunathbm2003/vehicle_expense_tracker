// Notifications on phones and computers, through the browser maker's push service (Web Push).
import * as webpush from 'web-push';

// The server posts to the address a browser hands in, so only the real push services are accepted.
const SERVICES = /^(fcm\.googleapis\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)*notify\.windows\.com)$/;
export function pushAddress(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.port && !u.username && SERVICES.test(u.hostname);
  } catch {
    return false;
  }
}

/** The key pair is made once and kept in the database: a new one would silence every device already signed up. */
export async function openPush({ db, subject }) {
  await db.query("INSERT INTO settings (name, value) VALUES ('vapid', $1::jsonb) ON CONFLICT DO NOTHING", [
    JSON.stringify(webpush.generateVAPIDKeys()),
  ]);
  const [{ value: keys }] = await db.query("SELECT value FROM settings WHERE name = 'vapid'");
  return {
    key: keys.publicKey,
    /** Throws an error with statusCode 404 or 410 when the device no longer wants notifications. */
    send: (sub, message) =>
      webpush.sendNotification(sub, JSON.stringify(message), {
        vapidDetails: { subject, ...keys },
        TTL: 3 * 24 * 3600, // a phone that is switched off still gets it within three days
        timeout: 10_000,
      }),
  };
}
