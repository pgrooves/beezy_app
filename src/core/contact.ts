/** How customers reach Beezy. */
export const BEEZY_PHONE = '504-609-0914';
const E164 = '+15046090914';

/** Opens the phone's own messages app. `?&body=` is the form iOS and Android both accept. */
export function textBeezy(body?: string): string {
  return body ? `sms:${E164}?&body=${encodeURIComponent(body)}` : `sms:${E164}`;
}
