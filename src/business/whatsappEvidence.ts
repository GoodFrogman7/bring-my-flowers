/** Browser captures are evidence for review, never trusted message-ingestion input. */
export interface WhatsAppCaptureRecord {
  id: string;
  displayedText: string;
  headers: string[];
  links: Array<{ href: string; text: string }>;
}

export interface WhatsAppCapture {
  schemaVersion: 1;
  source: string;
  groupName: string;
  capturedAt: string;
  displayTimestampTimezone: string;
  coverage: string;
  records: WhatsAppCaptureRecord[];
}

export interface WhatsAppEvidenceOptions {
  /** SHA-256 of the original file bytes, computed/verified by the caller, not reserialized JSON. */
  sourceSha256: string;
  /** Explicit evidence about the browser's displayed timezone, not the shop timezone. */
  verifiedDisplayTimezone?: { timeZone: string; evidenceRef: string };
}

export type CandidateSignal = 'hold-mention' | 'collection-mention' | 'conditional-payment-mention'
  | 'delivery-outcome-mention' | 'sheet-mention';
export type HeaderStatus = 'dated' | 'missing' | 'invalid' | 'conflicting';
export type TimestampStatus = 'unverified' | 'resolved-minute' | 'ambiguous' | 'nonexistent' | 'unavailable';

export interface DatedDisplayHeader {
  rawHeader: string;
  displayedSender: string;
  displayDate: string;
  displayTime: string;
  wallTime: string;
}

export interface WhatsAppEvidenceRecord extends WhatsAppCaptureRecord {
  headerStatus: HeaderStatus;
  datedHeaders: DatedDisplayHeader[];
  invalidHeaders: string[];
  unrecognizedHeaders: string[];
  /** Displayed calendar date only. Never an inferred delivery/effective date. */
  displayDate: string | null;
  timestamp: {
    status: TimestampStatus;
    precision: 'minute';
    wallTime?: string;
    timeZone?: string;
    timezoneEvidenceRef?: string;
    /** The start of the displayed minute, not a verified second-level send time. */
    utcMinute?: string;
    candidateUtcMinutes?: string[];
  };
  quoteBoundary: 'unknown';
  autoStagingEligible: false;
  /** Search hints across ALL displayed text, including possible quotes; not actions or facts. */
  candidateSignals: CandidateSignal[];
  reasons: string[];
}

export interface WhatsAppEvidenceAnalysis {
  sourceSha256: string;
  captureMetadata: Omit<WhatsAppCapture, 'records'>;
  records: WhatsAppEvidenceRecord[];
  summary: {
    totalRecords: number;
    headerStatusCounts: Record<HeaderStatus, number>;
    timestampStatusCounts: Record<TimestampStatus, number>;
    candidateSignalCounts: Record<CandidateSignal, number>;
    quoteUnknownRecords: number;
    autoStagingEligibleRecords: 0;
    uniqueDisplayDates: number;
    displayDateRange: { first: string; last: string } | null;
    completeness: 'unverified';
  };
}

function object(value: unknown, keys: string[], path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error(`${path} must be an object`);
  const result = value as Record<string, unknown>;
  if (Object.keys(result).some(key => !keys.includes(key))) throw new Error(`${path} has unsupported fields`);
  return result;
}

function text(value: unknown, max: number, path: string, allowEmpty = false): string {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && !value.trim())) {
    throw new Error(`${path} must be ${allowEmpty ? 'a' : 'a nonempty'} string of at most ${max} characters`);
  }
  return value;
}

function array(value: unknown, max: number, path: string): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new Error(`${path} must be an array of at most ${max} items`);
  return value;
}

function realDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Reject the entire malformed archive; do not silently omit records or normalize source text. */
export function validateWhatsAppCapture(value: unknown): WhatsAppCapture {
  const input = object(value, ['schemaVersion', 'source', 'groupName', 'capturedAt', 'displayTimestampTimezone', 'coverage', 'records'], 'capture');
  if (input.schemaVersion !== 1) throw new Error('capture.schemaVersion must be 1');
  const capturedAt = text(input.capturedAt, 30, 'capture.capturedAt');
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z$/.test(capturedAt)
    || !realDate(capturedAt.slice(0, 10))) throw new Error('capture.capturedAt must be a real UTC ISO timestamp');
  const ids = new Set<string>();
  let characters = 0;
  const records = array(input.records, 20_000, 'capture.records').map((item, index): WhatsAppCaptureRecord => {
    const path = `capture.records[${index}]`;
    const record = object(item, ['id', 'displayedText', 'headers', 'links'], path);
    const id = text(record.id, 256, `${path}.id`);
    if (id.trim() !== id || /[\u0000-\u0020\u007f]/.test(id)) throw new Error(`${path}.id must not contain whitespace or control characters`);
    if (ids.has(id)) throw new Error(`${path}.id duplicates an earlier record ID`);
    ids.add(id);
    const displayedText = text(record.displayedText, 32_768, `${path}.displayedText`);
    const headers = array(record.headers, 64, `${path}.headers`).map((header, i) => text(header, 2048, `${path}.headers[${i}]`));
    const links = array(record.links, 64, `${path}.links`).map((item, i) => {
      const linkPath = `${path}.links[${i}]`;
      const link = object(item, ['href', 'text'], linkPath);
      // Links are opaque evidence. Do not fetch, execute, or render them as trusted URLs.
      return { href: text(link.href, 8192, `${linkPath}.href`), text: text(link.text, 4096, `${linkPath}.text`, true) };
    });
    characters += id.length + displayedText.length + headers.join('').length + links.reduce((sum, link) => sum + link.href.length + link.text.length, 0);
    if (characters > 64 * 1024 * 1024) throw new Error('capture exceeds the 64 Mi-character evidence limit');
    return { id, displayedText, headers, links };
  });
  return {
    schemaVersion: 1, source: text(input.source, 1000, 'capture.source'), groupName: text(input.groupName, 500, 'capture.groupName'),
    capturedAt, displayTimestampTimezone: text(input.displayTimestampTimezone, 1000, 'capture.displayTimestampTimezone'),
    coverage: text(input.coverage, 20_000, 'capture.coverage'), records,
  };
}

function parseHeader(rawHeader: string): DatedDisplayHeader | null {
  const match = /^\[(\d{2}):(\d{2}), (\d{1,2})\/(\d{1,2})\/(\d{4})\] ([^\r\n]+):[ \t]*$/.exec(rawHeader);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59 || !match[6].trim()) return null;
  const displayDate = `${match[5]}-${match[3].padStart(2, '0')}-${match[4].padStart(2, '0')}`;
  if (!realDate(displayDate)) return null;
  const displayTime = `${match[1]}:${match[2]}`;
  return { rawHeader, displayedSender: match[6], displayDate, displayTime, wallTime: `${displayDate}T${displayTime}` };
}

function timezoneFormatter(value: string): Intl.DateTimeFormat {
  // Reject offset strings even on runtimes that allow them as Intl timeZone values.
  if (!/^[A-Za-z][A-Za-z0-9._+-]*(?:\/[A-Za-z0-9._+-]+)+$/.test(value) && value !== 'UTC') {
    throw new Error('verifiedDisplayTimezone.timeZone must be a named IANA timezone');
  }
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: value, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', calendar: 'gregory', numberingSystem: 'latn' });
  } catch { throw new Error('verifiedDisplayTimezone.timeZone must be a recognized IANA timezone'); }
}

function formattedWallTime(formatter: Intl.DateTimeFormat, instant: number): string {
  const parts = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(part => [part.type, part.value]));
  return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

/** Derive offsets from the timezone database and round-trip every candidate, never choose a fold side. */
function utcCandidates(wallTime: string, formatter: Intl.DateTimeFormat, offsetCache: Map<string, number[]>): string[] {
  const date = wallTime.slice(0, 10);
  const wallEpoch = Date.parse(`${wallTime}:00Z`);
  let offsets = offsetCache.get(date);
  if (!offsets) {
    const found = new Set<number>();
    const midday = Date.parse(`${date}T12:00:00Z`);
    // Sample both sides of any local transition, including full-day date-line changes.
    for (let hour = -48; hour <= 48; hour++) {
      const instant = midday + hour * 3_600_000;
      const localEpoch = Date.parse(`${formattedWallTime(formatter, instant)}Z`);
      if (Number.isFinite(localEpoch)) found.add(localEpoch - instant);
    }
    offsets = [...found];
    offsetCache.set(date, offsets);
  }
  return [...new Set(offsets.map(offset => wallEpoch - offset)
    .filter(instant => formattedWallTime(formatter, instant) === `${wallTime}:00`)
    .map(instant => new Date(instant).toISOString()))].sort();
}

function signals(body: string): CandidateSignal[] {
  const result: CandidateSignal[] = [];
  if (/\b(?:hdtnp|hold|no delivery|stop delivery)\b/i.test(body)) result.push('hold-mention');
  if (/\b(?:collection|collect|payment|paid)\b/i.test(body)) result.push('collection-mention');
  if (/\b(?:no delivery if|payment (?:before|prior to)|only if paid)\b/i.test(body)) result.push('conditional-payment-mention');
  if (/\b(?:delivered|delivery (?:done|completed|happened))\b/i.test(body)) result.push('delivery-outcome-mention');
  if (/\b(?:delivery|final|feedback)\s+sheet\b/i.test(body)) result.push('sheet-mention');
  return result;
}

/** Review-only classification. Even verified wall-time context cannot establish quote boundaries or outcomes. */
export function analyzeWhatsAppCapture(value: unknown, options: WhatsAppEvidenceOptions): WhatsAppEvidenceAnalysis {
  const capture = validateWhatsAppCapture(value);
  const settings = object(options, ['sourceSha256', 'verifiedDisplayTimezone'], 'options');
  const sourceSha256 = text(settings.sourceSha256, 64, 'options.sourceSha256');
  if (!/^[a-fA-F0-9]{64}$/.test(sourceSha256)) throw new Error('options.sourceSha256 must be a SHA-256 hex digest of the original bytes');
  let zone: { timeZone: string; evidenceRef: string } | undefined;
  let formatter: Intl.DateTimeFormat | undefined;
  if (settings.verifiedDisplayTimezone !== undefined) {
    const supplied = object(settings.verifiedDisplayTimezone, ['timeZone', 'evidenceRef'], 'verifiedDisplayTimezone');
    zone = { timeZone: text(supplied.timeZone, 100, 'verifiedDisplayTimezone.timeZone'), evidenceRef: text(supplied.evidenceRef, 2000, 'verifiedDisplayTimezone.evidenceRef') };
    formatter = timezoneFormatter(zone.timeZone);
  }
  const offsetCache = new Map<string, number[]>();
  const records = capture.records.map((record): WhatsAppEvidenceRecord => {
    const datedHeaders: DatedDisplayHeader[] = [];
    const invalidHeaders: string[] = [];
    const unrecognizedHeaders: string[] = [];
    for (const header of record.headers) {
      const parsed = parseHeader(header);
      if (parsed) datedHeaders.push(parsed);
      else if (/^\[/.test(header)) invalidHeaders.push(header);
      else unrecognizedHeaders.push(header);
    }
    const unique = [...new Map(datedHeaders.map(header => [JSON.stringify([header.wallTime, header.displayedSender]), header])).values()];
    const headerStatus: HeaderStatus = unique.length > 1 || (unique.length > 0 && invalidHeaders.length > 0) ? 'conflicting'
      : unique.length === 1 ? 'dated' : invalidHeaders.length > 0 ? 'invalid' : 'missing';
    const timestamp: WhatsAppEvidenceRecord['timestamp'] = { status: headerStatus === 'dated' ? 'unverified' : 'unavailable', precision: 'minute' };
    const reasons = ['Rendered text does not separate current content from quotes; all candidate mentions require source-context review.',
      'Displayed dates and sender labels are not verified delivery dates, sender identities, payment receipts, or completion evidence.'];
    if (headerStatus === 'dated') {
      timestamp.wallTime = unique[0].wallTime;
      if (zone && formatter) {
        timestamp.timeZone = zone.timeZone;
        timestamp.timezoneEvidenceRef = zone.evidenceRef;
        const candidates = utcCandidates(unique[0].wallTime, formatter, offsetCache);
        timestamp.status = candidates.length === 1 ? 'resolved-minute' : candidates.length > 1 ? 'ambiguous' : 'nonexistent';
        if (candidates.length === 1) timestamp.utcMinute = candidates[0];
        else {
          timestamp.candidateUtcMinutes = candidates;
          reasons.push(candidates.length ? 'The timezone repeats this wall-clock minute; no offset was selected.'
            : 'This wall-clock minute does not exist in the supplied timezone; no timestamp was assigned.');
        }
      } else reasons.push('The browser display timezone is unverified; no UTC timestamp was inferred.');
    } else reasons.push(`Dated header status is ${headerStatus}; no date or timestamp was inferred from the body or neighboring records.`);
    return { ...record, headerStatus, datedHeaders, invalidHeaders, unrecognizedHeaders,
      displayDate: headerStatus === 'dated' ? unique[0].displayDate : null, timestamp,
      quoteBoundary: 'unknown', autoStagingEligible: false, candidateSignals: signals(record.displayedText), reasons };
  });
  const { records: _records, ...captureMetadata } = capture;
  const summary: WhatsAppEvidenceAnalysis['summary'] = {
    totalRecords: records.length, headerStatusCounts: { dated: 0, missing: 0, invalid: 0, conflicting: 0 },
    timestampStatusCounts: { unverified: 0, 'resolved-minute': 0, ambiguous: 0, nonexistent: 0, unavailable: 0 },
    candidateSignalCounts: { 'hold-mention': 0, 'collection-mention': 0, 'conditional-payment-mention': 0, 'delivery-outcome-mention': 0, 'sheet-mention': 0 },
    quoteUnknownRecords: records.length, autoStagingEligibleRecords: 0, uniqueDisplayDates: 0, displayDateRange: null, completeness: 'unverified',
  };
  const dates = [...new Set(records.flatMap(record => record.displayDate ? [record.displayDate] : []))].sort();
  summary.uniqueDisplayDates = dates.length;
  if (dates.length) summary.displayDateRange = { first: dates[0], last: dates[dates.length - 1] };
  for (const record of records) {
    summary.headerStatusCounts[record.headerStatus]++;
    summary.timestampStatusCounts[record.timestamp.status]++;
    for (const signal of record.candidateSignals) summary.candidateSignalCounts[signal]++;
  }
  return { sourceSha256: sourceSha256.toLowerCase(), captureMetadata, records, summary };
}
