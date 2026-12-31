// The weekly reminder: which jobs are overdue or due soon, on all of a person's vehicles.
import { jobs, leftText } from '../../frontend/js/calc.js';

const HOUR = 3600e3;
// A little under seven days, so a check at the same time every day does not slip to the eighth.
const WEEK = 7 * 24 * HOUR - 4 * HOUR;
const FROM = 9,
  TO = 20; // no reminders at night
const html = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The date (YYYY-MM-DD) and hour on the clock in a time zone. */
export function clock(now, timeZone) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(now)
      .map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

/** Everything overdue or due soon, most urgent first: [{ vehicle, job, over, left }] */
export function dueNow(items, date) {
  return items
    .filter((x) => x.kind === 'bike')
    .flatMap((b) =>
      jobs(
        b,
        items.filter((x) => x.bike === b.id),
        date,
      )
        .filter(({ r }) => r.state === 'over' || r.state === 'soon')
        .map(({ t, r }) => ({ vehicle: b.name, job: t.name, over: r.state === 'over', left: leftText(r), f: r.f })),
    )
    .sort((a, b) => b.over - a.over || b.f - a.f);
}

export function compose(due, baseUrl, unsubscribe) {
  const over = due.filter((d) => d.over).length,
    title = over
      ? `${over} ${over === 1 ? 'job is' : 'jobs are'} overdue`
      : `${due.length} ${due.length === 1 ? 'job is' : 'jobs are'} due soon`,
    line = (d) => `${d.job}, ${d.left}`,
    groups = Object.entries(Object.groupBy(due, (d) => d.vehicle)),
    vehicles = groups.map(([v]) => v).join(', ');
  const short = due.slice(0, 4).map((d) => `${d.vehicle}: ${d.job}, ${d.left}`);
  if (due.length > 4) short.push(`and ${due.length - 4} more`);
  return {
    push: { title, body: short.join('\n'), url: '/' },
    mail: {
      subject: `${title}: ${vehicles}`.replace(/\s+/g, ' ').slice(0, 150),
      text: `${groups.map(([v, l]) => `${v}\n${l.map((d) => '- ' + line(d)).join('\n')}`).join('\n\n')}\n\nOpen your garage: ${baseUrl}/\n\nYou get this at most once a week, and only when something is due.\nStop these emails: ${unsubscribe}\n`,
      html: `<div style="font:16px/1.5 sans-serif;max-width:520px;padding:24px;background:#fff;color:#14191c"><h1 style="font-size:24px">${html(title)}</h1>${groups
        .map(
          ([v, l]) =>
            `<h2 style="font-size:18px;margin:24px 0 4px">${html(v)}</h2><ul style="margin:0;padding-left:20px">${l.map((d) => `<li>${html(d.job)}, <span${d.over ? ' style="color:#c3172c;font-weight:bold"' : ''}>${html(d.left)}</span></li>`).join('')}</ul>`,
        )
        .join(
          '',
        )}<p style="margin:28px 0"><a href="${html(baseUrl)}/" style="background:#ffc21a;color:#17130a;padding:12px 20px;border-radius:9px;text-decoration:none;font-weight:bold">Open your garage</a></p><p style="font-size:13px;color:#556168">You get this at most once a week, and only when something is due. <a href="${html(unsubscribe)}" style="color:#556168">Stop these emails</a></p></div>`,
      unsubscribe,
    },
  };
}

/** Returns run(now): checks everyone once and gives the number of people reminded. */
export function reminders({ db, push = null, mail = null, baseUrl, timeZone = 'Asia/Kolkata', log = console }) {
  async function remind(user, now, date) {
    const items = (
      await db.query("SELECT id, data FROM items WHERE user_id = $1 AND kind IN ('bike', 'odo', 'fuel', 'svc', 'task')", [user.id])
    ).map((r) => ({ ...r.data, id: r.id }));
    const due = dueNow(items, date);
    if (!due.length) return false;
    // Claim the week first, so two servers running at once cannot both send.
    const [mine] = await db.query(
      'UPDATE users SET reminded_at = $2 WHERE id = $1 AND (reminded_at IS NULL OR reminded_at < $3) RETURNING id',
      [user.id, now, new Date(now - WEEK)],
    );
    if (!mine) return false;
    const msg = compose(due, baseUrl, `${baseUrl}/api/unsubscribe?u=${user.unsub}`);
    let sent = 0;
    if (push)
      for (const d of await db.query('SELECT endpoint, p256dh, auth FROM devices WHERE user_id = $1', [user.id]))
        try {
          await push.send({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, msg.push);
          sent++;
        } catch (e) {
          if (e.statusCode === 404 || e.statusCode === 410) await db.query('DELETE FROM devices WHERE endpoint = $1', [d.endpoint]);
          else log.error(e, 'A reminder notification was not sent');
        }
    if (mail && user.remind_email)
      try {
        await mail({ to: user.email, ...msg.mail });
        sent++;
      } catch (e) {
        log.error(e, 'A reminder email was not sent');
      }
    // Nothing got through: give the week back, so the next check tries again.
    if (!sent) await db.query('UPDATE users SET reminded_at = $2 WHERE id = $1', [user.id, user.reminded_at]);
    return sent > 0;
  }
  return async function run(now = new Date()) {
    const { date, hour } = clock(now, timeZone);
    if (hour < FROM || hour >= TO) return 0;
    const users = await db.query(
      `SELECT id, email, remind_email, unsub, reminded_at FROM users u WHERE (reminded_at IS NULL OR reminded_at < $1)
      AND ((remind_email AND $2) OR ($3 AND EXISTS (SELECT 1 FROM devices d WHERE d.user_id = u.id)))`,
      [new Date(now - WEEK), !!mail, !!push],
    );
    let n = 0;
    for (const u of users)
      try {
        if (await remind(u, now, date)) n++;
      } catch (e) {
        log.error(e, 'A reminder check failed');
      }
    return n;
  };
}
