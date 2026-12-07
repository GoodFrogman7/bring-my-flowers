export interface OrderAmountEvidence {
  value: number | null;
  status: 'known' | 'missing' | 'conflicting' | 'invalid';
}

/** Read explicit price wording only. Quantities, phone numbers and addresses
 * are not prices. Multiple distinct amounts require review, not first-match wins. */
export function extractOrderAmount(text: string): OrderAmountEvidence {
  const number = '([+-]?\\d[\\d,]*(?:\\.\\d+)?)';
  const currency = '(?:rs\\.?|inr|₹)';
  const end = '(?![\\w.,])';
  const patterns = [
    new RegExp(`\\bamount\\s*[:=]?\\s*(?:${currency}\\s*)?${number}${end}`, 'gi'),
    new RegExp(`\\b(?:paytm|gpay|google\\s*pay|phonepe|upi)\\s+(?:(?:done|paid|sent)\\s+)?(?:${currency}\\s*)?${number}${end}`, 'gi'),
    // A whole price line is unambiguous; "bouquet of 12 roses" is not.
    new RegExp(`^[ \\t]*(?:bouquet|basket|arrangement)[ \\t]+(?:of|for)[ \\t]+(?:${currency}[ \\t]*)?${number}[ \\t]*(?:/-)?[ \\t]*[.!]?[ \\t]*\\r?$`, 'gim'),
    new RegExp(`\\b(?:bouquet|basket|arrangement)\\s+(?:(?:of|for)\\s+)?${currency}\\s*${number}${end}`, 'gi'),
    new RegExp(`\\b(?:bouquet|basket|arrangement)\\s+(?:(?:of|for)\\s+)?${number}\\s*/-`, 'gi'),
  ];
  const values = new Set<number>();
  let invalid = false;
  const partialMarker = /\b(?:advance|deposit|partial|part[- ]payment|balance|remaining)\b/i;
  const numericContinuation = new RegExp(`^(?:[ \\t]*(?:/-)?[ \\t]*(?:[-–—/+*×][ \\t]*(?:${currency}[ \\t]*)?\\d|(?:to|or|and)[ \\t]+(?:${currency}[ \\t]*)?\\d)|[ \\t]+\\d)`, 'i');
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const suffix = text.slice(match.index! + match[0].length);
      // Do not accept only the first number in a range, alternative, or a
      // space-separated amount. Stay on the same line: the next line may be a quantity.
      const continuation = numericContinuation.test(suffix);
      const lineStart = text.lastIndexOf('\n', match.index!) + 1;
      const lineEnd = text.indexOf('\n', match.index!);
      const line = text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
      const paymentCandidate = /^(?:paytm|gpay|google\s*pay|phonepe|upi)\b/i.test(match[0]);
      const partialPayment = partialMarker.test(line) || (paymentCandidate && partialMarker.test(text));
      const raw = match[1];
      const valid = /^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(raw);
      const value = Number(raw.replace(/,/g, ''));
      if (continuation || partialPayment || !valid || !Number.isFinite(value) || value < 0 || value > 999999) invalid = true;
      else values.add(value);
    }
  }
  if (invalid) return { value: null, status: 'invalid' };
  if (values.size > 1) return { value: null, status: 'conflicting' };
  return values.size ? { value: [...values][0], status: 'known' } : { value: null, status: 'missing' };
}
