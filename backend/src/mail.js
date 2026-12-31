// Sends email through Resend's web API. Render's free plan blocks the usual mail ports, so SMTP is not an option.
export function mailer({ apiKey, from, fetch = globalThis.fetch }) {
  if (!apiKey || !from) return null;
  return async ({ to, subject, text, html, unsubscribe }) => {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        from,
        to: [to],
        subject,
        text,
        html,
        headers: { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new Error(`Resend answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
  };
}
