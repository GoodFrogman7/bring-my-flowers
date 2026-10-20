function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

export function generateOrderId(): string {
  return makeId('ORD');
}

export function generateRecurringId(): string {
  return makeId('REC');
}

/** One-off order from the "Updates" WhatsApp group, distinct from Master-imported B- prefixes. */
export function generateOneOffOrderId(): string {
  return makeId('GU');
}

/**
 * Phone equality across transports: Baileys reports "919876543210", Twilio
 * "+919876543210", and config may hold either. Compare digits only.
 */
export function samePhone(a: string, b: string): boolean {
  const digitsA = a.replace(/\D/g, '');
  return digitsA !== '' && digitsA === b.replace(/\D/g, '');
}
