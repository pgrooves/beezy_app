// What the customer reads when Beezy confirms or turns down a booking.
//
// Pure, so it is tested in Node with the rest of the suite. Table layout and
// inline styles only, matching supabase/templates: mail apps strip the rest.

export interface BookingEmail {
  status: 'confirmed' | 'cancelled';
  firstName: string;
  services: string[];
  vehicle: string;
  /** ISO instant; shown in New Orleans time. */
  scheduledAt: string;
  address: string;
  totalCents: number;
  /** Beezy still has to settle the price from the photos. */
  needsReview: boolean;
}

export const BEEZY_EMAIL = 'beezyluxurydetailing@gmail.com';
const PHONE = '504-609-0914';

const dateFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', weekday: 'long', month: 'long', day: 'numeric',
});
const timeFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit',
});

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const money = (cents: number) =>
  `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0 })}`;

export function bookingEmail(b: BookingEmail): { subject: string; html: string; text: string } {
  const at = new Date(b.scheduledAt);
  const date = dateFormat.format(at);
  // Intl puts a narrow no-break space before AM/PM; some mail apps show a box.
  const time = timeFormat.format(at).replace(/\s/g, ' ');
  const hello = b.firstName ? `Hi ${b.firstName},` : 'Hi,';
  const confirmed = b.status === 'confirmed';

  const subject = confirmed ? `You're booked: ${date} at ${time}` : `Beezy can't make ${date}`;
  const heading = confirmed ? 'You’re booked' : 'That time won’t work';
  const intro = confirmed
    ? 'Beezy confirmed your appointment. We come to you, with our own water and power.'
    : `Beezy can’t make ${date} at ${time}, so that booking is off. Pick another time in the app, or text us and we’ll find one with you.`;
  const rows: [string, string][] = [
    ['When', `${date} at ${time}`],
    ['Service', b.services.join(' + ')],
    ['Vehicle', b.vehicle],
    ...(confirmed
      ? ([
          ['Where', b.address],
          [b.needsReview ? 'Estimate, final price confirmed on site' : 'Estimate', money(b.totalCents)],
        ] as [string, string][])
      : []),
  ];
  const closing = confirmed
    ? `Need to change something? Reply to this email or text ${PHONE}. You can cancel from the app.`
    : `Reply to this email or text ${PHONE}.`;

  const text = [
    hello, '', intro, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', closing, '',
    'Make life easy, call Beezy.',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:0;background:#F7F6F3;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F7F6F3;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;background:#FFFFFF;border:1px solid #E5E5E5;border-radius:20px;">
<tr><td align="center" style="padding:36px 32px 8px 32px;">
<img src="https://pgrooves.github.io/beezy_app/brand/logo-horizontal-ink.png" width="180" height="60" alt="Beezy Luxury Detailing" style="display:block;border:0;width:180px;height:auto;">
</td></tr>
<tr><td style="padding:20px 32px 0 32px;font-family:Helvetica,Arial,sans-serif;">
<h1 style="margin:0;font-size:24px;line-height:30px;font-weight:400;color:#212121;">${escapeHtml(heading)}</h1>
<p style="margin:16px 0 0 0;font-size:16px;line-height:24px;color:#212121;">${escapeHtml(hello)}</p>
<p style="margin:8px 0 0 0;font-size:16px;line-height:24px;color:#212121;">${escapeHtml(intro)}</p>
</td></tr>
<tr><td style="padding:24px 32px 0 32px;font-family:Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${rows
  .map(
    ([k, v]) =>
      `<tr><td style="border-top:1px solid #E5E5E5;padding:12px 0;"><span style="font-size:12px;line-height:18px;color:#6E6E6E;">${escapeHtml(k)}</span><br><span style="font-size:16px;line-height:24px;color:#212121;">${escapeHtml(v)}</span></td></tr>`,
  )
  .join('\n')}
</table>
</td></tr>
<tr><td style="padding:16px 32px 32px 32px;font-family:Helvetica,Arial,sans-serif;">
<p style="margin:0;font-size:14px;line-height:21px;color:#6E6E6E;">${escapeHtml(closing)}</p>
</td></tr>
<tr><td style="border-top:1px solid #E5E5E5;padding:20px 32px;font-family:Helvetica,Arial,sans-serif;" align="center">
<p style="margin:0;font-size:13px;line-height:20px;color:#866A2D;letter-spacing:1px;">Make life easy, call Beezy.</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

  return { subject, html, text };
}
