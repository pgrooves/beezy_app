// booking-email — tells a customer that Beezy confirmed or turned down their
// booking. See docs/DECISIONS.md#0027.
//
// Staff only. The request names a booking and nothing else: who it goes to
// and what it says come from the database, so this cannot be used to send
// anyone anything else. Each status is emailed once.
//
// Secrets, set in Supabase (never in the repo or a chat):
//   SMTP_USER  the Gmail address that sends
//   SMTP_PASS  a Google app password for it
// Until both exist every call answers `not_configured`, and the app asks
// Beezy to text instead. Port 465, because edge functions cannot reach 587.

import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@10.6.5';
import { BEEZY_EMAIL, bookingEmail } from './message.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' });

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json(401, { error: 'Sign in again, then retry.' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const asCaller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const { data: userData, error: userError } = await asCaller.auth.getUser();
  if (userError || !userData.user) return json(401, { error: 'Sign in again, then retry.' });

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const { data: caller } = await admin
    .from('profiles').select('role').eq('id', userData.user.id).maybeSingle();
  if (caller?.role !== 'owner' && caller?.role !== 'admin') return json(403, { error: 'Staff only.' });

  const { bookingId } = await req.json().catch(() => ({}));
  if (typeof bookingId !== 'string') return json(400, { error: 'Which booking?' });

  const user = Deno.env.get('SMTP_USER');
  const pass = Deno.env.get('SMTP_PASS');
  if (!user || !pass) return json(200, { sent: false, reason: 'not_configured' });

  const { data: booking, error: bookingError } = await admin
    .from('bookings')
    .select('id, status, emailed_status, scheduled_at, vehicle_label, service_ids, address_line1, city, postal_code, subtotal_cents, needs_review, client:profiles!bookings_client_id_fkey(full_name, email)')
    .eq('id', bookingId)
    .maybeSingle();
  if (bookingError) return json(500, { error: 'Couldn’t read that booking.' });
  if (!booking) return json(404, { error: 'No such booking.' });
  const { status } = booking;
  if (status !== 'confirmed' && status !== 'cancelled') return json(409, { error: 'Nothing to send yet.' });

  // One customer per booking, but the untyped client infers a list.
  const client = booking.client as unknown as { full_name: string | null; email: string | null } | null;
  if (!client?.email) return json(200, { sent: false, reason: 'no_email' });

  // Claim it before sending. Two taps, or two owners, race on this update and
  // only one gets the row back.
  const { data: claimed, error: claimError } = await admin
    .from('bookings')
    .update({ emailed_status: status })
    .eq('id', booking.id)
    .eq('status', status)
    .or(`emailed_status.is.null,emailed_status.neq.${status}`)
    .select('id');
  if (claimError) return json(500, { error: 'Couldn’t send that email.' });
  if (!claimed.length) return json(200, { sent: false, reason: 'already_sent' });

  try {
    const { data: services, error } = await admin
      .from('services').select('id, name').in('id', booking.service_ids);
    if (error) throw new Error('services');
    const names = new Map(services.map((s) => [s.id, s.name]));

    const message = bookingEmail({
      status,
      firstName: client.full_name?.trim().split(/\s+/)[0] ?? '',
      services: booking.service_ids.map((id: string) => names.get(id) ?? 'Detail'),
      vehicle: booking.vehicle_label,
      scheduledAt: booking.scheduled_at,
      address: [booking.address_line1, [booking.city, booking.postal_code].filter(Boolean).join(' ')]
        .filter(Boolean).join(', '),
      totalCents: booking.subtotal_cents,
      needsReview: booking.needs_review,
    });

    await nodemailer
      .createTransport({
        host: Deno.env.get('SMTP_HOST') ?? 'smtp.gmail.com',
        port: Number(Deno.env.get('SMTP_PORT') ?? 465),
        secure: true,
        auth: { user, pass },
        connectionTimeout: 10_000,
        socketTimeout: 15_000,
      })
      .sendMail({
        from: { name: 'Beezy', address: user },
        // The sender is a stand-in for now; replies must still reach Beezy.
        replyTo: BEEZY_EMAIL,
        to: client.email,
        ...message,
      });
  } catch (error) {
    // Give the claim back so it can be tried again. No address in the log.
    await admin.from('bookings').update({ emailed_status: booking.emailed_status }).eq('id', booking.id);
    console.error('booking-email: send failed', booking.id, (error as { code?: string }).code ?? '');
    return json(200, { sent: false, reason: 'failed' });
  }
  return json(200, { sent: true });
});
