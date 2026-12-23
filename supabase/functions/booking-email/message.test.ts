import { describe, expect, it } from 'vitest';
import { bookingEmail, type BookingEmail } from './message';

const booking: BookingEmail = {
  status: 'confirmed',
  firstName: 'Dana',
  services: ['Luxe Wash', 'Clay Bar'],
  vehicle: '2023 Porsche Macan',
  scheduledAt: '2026-12-28T15:30:00Z',
  address: '1428 Napoleon Ave, New Orleans 70115',
  totalCents: 17000,
  needsReview: false,
};

describe('booking email', () => {
  it('confirms with the time in New Orleans, wherever it is sent from', () => {
    const { subject, text, html } = bookingEmail(booking);
    expect(subject).toBe("You're booked: Monday, December 28 at 9:30 AM");
    for (const body of [text, html]) {
      for (const part of ['Hi Dana,', 'Luxe Wash + Clay Bar', '2023 Porsche Macan', '1428 Napoleon Ave', '$170']) {
        expect(body).toContain(part);
      }
    }
  });

  it('says when the price is still Beezy’s to settle', () => {
    expect(bookingEmail({ ...booking, needsReview: true }).text).toContain('final price confirmed on site: $170');
  });

  it('turns a time down without a price or an address', () => {
    const { subject, text } = bookingEmail({ ...booking, status: 'cancelled' });
    expect(subject).toBe("Beezy can't make Monday, December 28");
    expect(text).toContain('Pick another time');
    expect(text).not.toContain('$170');
    expect(text).not.toContain('Napoleon');
  });

  it('never lets what a customer typed become markup', () => {
    const { html } = bookingEmail({ ...booking, firstName: '<img src=x>', address: '"><script>x</script>' });
    expect(html).not.toContain('<img src=x>');
    expect(html).not.toContain('<script>');
  });

  it('reads well with no name on file', () => {
    expect(bookingEmail({ ...booking, firstName: '' }).text.startsWith('Hi,\n')).toBe(true);
  });
});
