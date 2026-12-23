import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useBookings, useData, useServices } from '../../app/data';
import { STATUS_LABEL, canCancel } from '../../core/rows';
import {
  Button,
  Card,
  Chip,
  DetailHeader,
  EmptyState,
  FormMessage,
  ListRow,
  Screen,
  ScreenHeader,
  SectionHeader,
} from '../../components/ui';
import { cx } from '../../components/ui/cx';
import { assetUrl } from '../../lib/assets';
import { useAppearance, type ThemePreference } from '../../theme/useAppearance';
import { MONTHLY_DETAIL_CENTS, formatMoney } from '../../core/pricing';
import { BEEZY_PHONE, textBeezy } from '../../core/contact';
import { BUSINESS_TIME_ZONE } from '../../core/schedule';
import { FREE_TRAVEL_CITIES, TRAVEL_FEE_CENTS } from '../../core/travel';

const longDate = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: BUSINESS_TIME_ZONE,
});

// ---------------------------------------------------------------------------
// Booking detail
// ---------------------------------------------------------------------------

export function BookingDetail() {
  const { bookingId } = useParams();
  const { bookings, state } = useBookings();
  const { services } = useServices();
  const cancelBooking = useData((s) => s.cancelBooking);
  const photoUrls = useData((s) => s.photoUrls);
  const [photos, setPhotos] = useState<{ slot: string | null; url: string }[]>([]);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const booking = bookings.find((b) => b.id === bookingId);

  useEffect(() => {
    if (!bookingId) return;
    let live = true;
    void photoUrls(bookingId).then((urls) => live && setPhotos(urls));
    return () => {
      live = false;
    };
  }, [bookingId, photoUrls]);

  if (state !== 'ready') {
    return (
      <Screen>
        <DetailHeader to="/detailing" label="Home" />
      </Screen>
    );
  }

  if (!booking) {
    return (
      <Screen>
        <ScreenHeader title="Not found" />
        <EmptyState title="No such booking" body="It may have been removed." action={<Button to="/detailing">Home</Button>} />
      </Screen>
    );
  }

  const names = booking.serviceIds.map((id) => services.find((s) => s.id === id)?.name ?? 'Service');
  const tone = booking.status === 'requested' ? 'warning' : booking.status === 'cancelled' ? 'neutral' : 'success';

  return (
    <Screen>
      <DetailHeader to="/detailing" label="Home" />
      <h1 className="font-display mt-[var(--space-lg)] text-[28px] leading-[34px]">{names.join(' + ')}</h1>
      <p className="tabular mt-[var(--space-sm)] text-[15px] leading-[23px] text-[var(--c-ink-muted)]">
        {longDate.format(new Date(booking.scheduledAt))}
      </p>
      <div className="mt-[var(--space-lg)]">
        <Chip tone={tone}>{STATUS_LABEL[booking.status]}</Chip>
      </div>
      {booking.status === 'requested' && (
        <p className="mt-[var(--space-md)] text-[13px] leading-[19px] text-[var(--c-ink-subtle)]">
          You&rsquo;ll get an email when Beezy confirms the time. It changes to Confirmed here too.
        </p>
      )}

      <SectionHeader title="Details" />
      <Card padded={false}>
        <div className="px-[var(--space-xl)]">
          <ListRow label="Vehicle" trailing={<span className="text-[14px] text-[var(--c-ink-muted)]">{booking.vehicleLabel}</span>} />
          <ListRow
            label="Where"
            trailing={<span className="text-right text-[14px] text-[var(--c-ink-muted)]">{booking.address.line1}</span>}
          />
          {booking.address.gateCode && (
            <ListRow
              label="Gate code"
              trailing={<span className="tabular text-[14px] text-[var(--c-ink-muted)]">{booking.address.gateCode}</span>}
            />
          )}
          <ListRow
            label={booking.finalCents ? 'Final price' : 'Estimate'}
            trailing={<span className="tabular text-[14px]">{formatMoney(booking.finalCents ?? booking.totalCents)}</span>}
          />
        </div>
      </Card>

      {photos.length > 0 && (
        <>
          <SectionHeader title="Your photos" />
          <div className="grid grid-cols-2 gap-[var(--space-md)]">
            {photos.map((photo) => (
              <img
                key={photo.url}
                src={photo.url}
                alt={photo.slot ? `Condition photo: ${photo.slot.replace('_', ' ')}` : 'Condition photo'}
                className="aspect-[4/3] w-full rounded-[var(--radius-card)] object-cover"
                loading="lazy"
              />
            ))}
          </div>
        </>
      )}

      {canCancel(booking) && (
        <div className="mt-[var(--space-2xl)]">
          {!confirmCancel ? (
            <Button variant="ghost" full onClick={() => setConfirmCancel(true)}>
              Cancel booking
            </Button>
          ) : (
            <div className="rounded-[var(--radius-card)] border border-[var(--c-danger)] p-[var(--space-lg)]">
              <p className="text-[14px] leading-[21px] text-[var(--c-ink-muted)]">
                Cancel this booking? To move it instead, cancel and book the new time.
              </p>
              {error && <FormMessage>{error}</FormMessage>}
              <div className="mt-[var(--space-lg)] flex gap-[var(--space-md)]">
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    const result = await cancelBooking(booking.id);
                    setBusy(false);
                    if (result.error) setError(result.error);
                    else setConfirmCancel(false);
                  }}
                >
                  {busy ? 'Cancelling…' : 'Cancel it'}
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => setConfirmCancel(false)}>
                  Keep it
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </Screen>
  );
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

export function PlanScreen() {
  return (
    <Screen>
      <ScreenHeader eyebrow="Regular visits" title="Monthly detailing" />
      <Card>
        <p className="text-[15px] leading-[23px] text-[var(--c-ink-muted)]">
          {formatMoney(MONTHLY_DETAIL_CENTS)} a month for one Express Wash. Beezy keeps regular customers on a monthly
          schedule, so the car never gets away from you. Text him the car and the day that suits, and he&rsquo;ll set it up with you.
        </p>
        <div className="mt-[var(--space-xl)]">
          <Button full href={textBeezy('Hi Beezy, I’d like to set up a monthly detail.')}>
            Text Beezy
          </Button>
        </div>
      </Card>
    </Screen>
  );
}

// ---------------------------------------------------------------------------
// About
// ---------------------------------------------------------------------------

export function AboutScreen() {
  return (
    <Screen>
      <ScreenHeader eyebrow="Meet" title="Beezy" />

      <img
        src={assetUrl('brand/photos/owner-portrait.webp')}
        alt="Brandon Schneider"
        className="aspect-[4/5] w-full rounded-[var(--radius-card)] object-cover"
      />

      <div className="mt-[var(--space-2xl)] space-y-[var(--space-lg)] text-[15px] leading-[24px] text-[var(--c-ink-muted)]">
        <p>
          Brandon &ldquo;Beezy&rdquo; Schneider has been detailing cars around New Orleans for
          years. Married, two young sons, and a standard for other people&rsquo;s vehicles that he
          holds to his own.
        </p>
        <p>
          Every car gets the same attention regardless of what it is. That is the whole business
          model, and it is why most of the work comes from people who have already booked once.
        </p>
      </div>

      <SectionHeader title="Why Beezy" />
      <div className="space-y-[var(--space-md)]">
        {[
          ['He comes to you', 'Driveway, office lot, wherever the car sits. You keep your day.'],
          ['Nothing needed from you', 'The van carries its own water and power. No hookup, no hose.'],
          ['One standard, every time', 'Every car gets the same care, no matter what it is.'],
        ].map(([title, body]) => (
          <Card key={title}>
            <h3 className="text-[15px] leading-[23px]">{title}</h3>
            <p className="mt-[var(--space-xs)] text-[14px] leading-[21px] text-[var(--c-ink-muted)]">
              {body}
            </p>
          </Card>
        ))}
      </div>

      <SectionHeader title="The Beezy-Mobile" />
      <img
        src={assetUrl('brand/photos/beezy-mobile-van.webp')}
        alt="The Beezy-Mobile"
        className="aspect-[4/3] w-full rounded-[var(--radius-card)] object-cover"
      />
      <p className="mt-[var(--space-lg)] text-[15px] leading-[24px] text-[var(--c-ink-muted)]">
        Fully self-contained. Water, power, and every product the job needs travel with it — so a
        detail happens wherever the car happens to be.
      </p>

      <SectionHeader title="Get in touch" />
      <Card padded={false}>
        <div className="px-[var(--space-xl)]">
          <ListRow label="Text or call" detail={BEEZY_PHONE} />
          <ListRow label="Email" detail="beezyluxurydetailing@gmail.com" />
          <ListRow label="Instagram" detail="@beezy.luxury.detailing" />
        </div>
      </Card>

      <p className="eyebrow mt-[var(--space-2xl)] text-center text-[var(--c-accent-text)]">
        Ridin&rsquo; dirty? Not on my watch
      </p>
    </Screen>
  );
}

// ---------------------------------------------------------------------------
// Service area · FAQ · Messages
// ---------------------------------------------------------------------------

export function ServiceAreaScreen() {
  return (
    <Screen>
      <ScreenHeader eyebrow="Where he goes" title="Service area" />
      <Card>
        <p className="text-[15px] leading-[23px] text-[var(--c-ink-muted)]">
          No travel fee in these towns. Anywhere else, Beezy still comes to you for a flat{' '}
          {formatMoney(TRAVEL_FEE_CENTS)}, shown before you book.
        </p>
      </Card>
      <SectionHeader title="No travel fee" />
      <div className="flex flex-wrap gap-[var(--space-sm)]">
        {FREE_TRAVEL_CITIES.map((area) => (
          <Chip key={area}>{area}</Chip>
        ))}
      </div>
    </Screen>
  );
}

const FAQS = [
  ['Do you need my water or power?', 'No. The van carries both. Park it near the car and that is all it takes.'],
  ['How long does it take?', 'An Express Wash is about two hours. A full Beezy Wash on a big SUV can be most of a day. The app tells you before you book.'],
  ['When does Beezy work?', 'Monday to Saturday, 7 to 5, except major holidays. The app only shows times that are open.'],
  ['What if it rains?', 'Beezy will text you and move it. No charge for weather.'],
  ['Why is the price a range?', 'Size and condition change the work. Your photos set the estimate, and Beezy confirms it before he starts.'],
  ['Do I need to be there?', 'No, as long as he can reach the car. Leave a gate code in the booking.'],
];

export function FaqScreen() {
  return (
    <Screen>
      <ScreenHeader eyebrow="Questions" title="FAQ" />
      <div className="space-y-[var(--space-md)]">
        {FAQS.map(([q, a]) => (
          <Card key={q}>
            <h3 className="text-[15px] leading-[23px]">{q}</h3>
            <p className="mt-[var(--space-sm)] text-[14px] leading-[21px] text-[var(--c-ink-muted)]">
              {a}
            </p>
          </Card>
        ))}
      </div>
    </Screen>
  );
}

export function MessagesScreen() {
  return (
    <Screen>
      <ScreenHeader eyebrow="Talk to" title="Beezy" />
      <Card>
        <p className="text-[15px] leading-[23px] text-[var(--c-ink-muted)]">
          The quickest way to reach Beezy is a text.
        </p>
        <div className="mt-[var(--space-xl)]">
          <Button full href={textBeezy()}>
            Text {BEEZY_PHONE}
          </Button>
        </div>
      </Card>
    </Screen>
  );
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export function AppearanceScreen() {
  const { preference, setPreference } = useAppearance();
  const options: ThemePreference[] = ['light', 'dark', 'system'];

  return (
    <Screen>
      <ScreenHeader eyebrow="Settings" title="Appearance" />
      <div
        role="radiogroup"
        aria-label="Appearance"
        className="flex gap-[var(--space-xs)] rounded-[var(--radius-full)] border border-[var(--c-hairline)] p-[var(--space-xs)]"
      >
        {options.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={preference === option}
            onClick={() => setPreference(option)}
            className={cx(
              'eyebrow flex-1 rounded-[var(--radius-full)] px-[var(--space-lg)] transition-colors',
              preference === option
                ? 'bg-[var(--c-brand)] text-[var(--c-on-brand)]'
                : 'text-[var(--c-ink-muted)]',
            )}
            style={{ transitionDuration: 'var(--motion-fast)' }}
          >
            {option}
          </button>
        ))}
      </div>
      <p className="mt-[var(--space-lg)] text-[13px] leading-[19px] text-[var(--c-ink-subtle)]">
        System follows your phone&rsquo;s own light and dark setting.
      </p>
    </Screen>
  );
}
