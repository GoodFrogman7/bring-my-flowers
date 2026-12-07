import { describe, expect, it } from 'vitest';
import { analyzeWhatsAppCapture, validateWhatsAppCapture, WhatsAppCapture, WhatsAppCaptureRecord } from '../src/business/whatsappEvidence';

const SHA = 'a'.repeat(64);
const NY = { timeZone: 'America/New_York', evidenceRef: 'reviewed browser timezone setting' };

function record(id = 'fixture-1', header = '[12:55, 12/2/2026] Staff Fixture: '): WhatsAppCaptureRecord {
  return { id, displayedText: 'Staff Fixture\nCollection only\nCustomer Fixture\n12:55', headers: header ? [header] : [], links: [] };
}

function capture(records = [record()]): WhatsAppCapture {
  return { schemaVersion: 1, source: 'Synthetic browser capture', groupName: 'Fixture group', capturedAt: '2026-12-07T18:17:45.653Z',
    displayTimestampTimezone: 'unverified; original UI headers', coverage: 'Partial capture, completeness unverified.', records };
}

describe('validateWhatsAppCapture', () => {
  it('preserves every raw field including whitespace, duplicate headers and opaque links without mutating input', () => {
    const item = record();
    item.displayedText = '  Sender\r\nQuoted HDTNP\r\nCustomer Fixture\n  current reply\n12:55  ';
    item.headers.push(item.headers[0], 'Image');
    item.links = [{ href: 'blob:https://example.invalid/fixture', text: '' }, { href: 'https://example.invalid/sheet?q=a%20b', text: ' Sheet  ' }];
    const input = capture([item]);
    const before = JSON.stringify(input);
    const result = validateWhatsAppCapture(input);
    expect(result).toEqual(input);
    expect(JSON.stringify(input)).toBe(before);
    expect(result.records[0]).not.toBe(item);
    expect(result.records[0].links[0]).not.toBe(item.links[0]);
  });

  it('rejects duplicate IDs even if the body differs, but retains repeated messages with distinct IDs', () => {
    const first = record();
    const duplicate = { ...record(), displayedText: 'Different body' };
    expect(() => validateWhatsAppCapture(capture([first, duplicate]))).toThrow(/duplicates/);
    expect(validateWhatsAppCapture(capture([first, { ...first, id: 'fixture-2' }])).records).toHaveLength(2);
  });

  it.each([
    ['unknown schema', (value: any) => { value.schemaVersion = 2; }],
    ['extra envelope fields', (value: any) => { value.timezone = 'Asia/Kolkata'; }],
    ['extra record fields', (value: any) => { value.records[0].approved = true; }],
    ['nonobject record', (value: any) => { value.records[0] = null; }],
    ['empty ID', (value: any) => { value.records[0].id = ''; }],
    ['padded ID', (value: any) => { value.records[0].id = ' fixture '; }],
    ['empty body', (value: any) => { value.records[0].displayedText = '  '; }],
    ['oversized body', (value: any) => { value.records[0].displayedText = 'x'.repeat(32_769); }],
    ['oversized record array', (value: any) => { value.records = Array(20_001).fill(record()); }],
    ['oversized header array', (value: any) => { value.records[0].headers = Array(65).fill('header'); }],
    ['oversized link array', (value: any) => { value.records[0].links = Array(65).fill({ href: 'x', text: '' }); }],
    ['invalid link shape', (value: any) => { value.records[0].links = ['https://example.invalid']; }],
    ['unknown link field', (value: any) => { value.records[0].links = [{ href: 'x', text: '', approved: true }]; }],
    ['invalid timestamp date', (value: any) => { value.capturedAt = '2026-02-30T18:17:45Z'; }],
    ['invalid timestamp time', (value: any) => { value.capturedAt = '2026-12-07T24:00:00Z'; }],
    ['timestamp without timezone', (value: any) => { value.capturedAt = '2026-12-07T18:17:45'; }],
    ['year zero timestamp', (value: any) => { value.capturedAt = '0000-12-07T18:17:45Z'; }],
  ])('rejects %s without returning a partial archive', (_label, alter) => {
    const input = capture();
    alter(input);
    expect(() => validateWhatsAppCapture(input)).toThrow();
  });

  it('accepts an empty capture without claiming coverage or completeness', () => {
    const result = analyzeWhatsAppCapture(capture([]), { sourceSha256: SHA });
    expect(result.summary).toMatchObject({ totalRecords: 0, displayDateRange: null, uniqueDisplayDates: 0, completeness: 'unverified' });
  });
});

describe('analyzeWhatsAppCapture', () => {
  it('preserves dated wall time without assuming the shop timezone or trusting timezone prose', () => {
    const input = capture();
    input.displayTimestampTimezone = 'Asia/Kolkata';
    const result = analyzeWhatsAppCapture(input, { sourceSha256: SHA.toUpperCase() });
    expect(result.sourceSha256).toBe(SHA);
    expect(result.captureMetadata).toEqual({ ...input, records: undefined });
    expect(result.captureMetadata).not.toHaveProperty('records');
    expect(result.records[0]).toMatchObject({ id: 'fixture-1', headerStatus: 'dated', displayDate: '2026-12-02',
      timestamp: { status: 'unverified', wallTime: '2026-12-02T12:55', precision: 'minute' }, quoteBoundary: 'unknown', autoStagingEligible: false });
    expect(result.records[0].timestamp.utcMinute).toBeUndefined();
    expect(result.summary.timestampStatusCounts.unverified).toBe(1);
  });

  it('does not date headerless media or recover a quoted timestamp from displayed text or adjacent records', () => {
    const media = record('media', '');
    media.displayedText = '[12:30, 12/1/2026] Older Sender: \nQuoted old list\nImage\n13:00';
    const result = analyzeWhatsAppCapture(capture([record(), media, record('next', '[13:10, 12/3/2026] Staff Fixture: ')]), { sourceSha256: SHA });
    expect(result.records[1]).toMatchObject({ headerStatus: 'missing', displayDate: null, datedHeaders: [], timestamp: { status: 'unavailable' } });
    expect(result.summary).toMatchObject({ headerStatusCounts: { dated: 2, missing: 1 }, uniqueDisplayDates: 2,
      displayDateRange: { first: '2026-12-02', last: '2026-12-03' }, completeness: 'unverified' });
  });

  it.each(['[12:55, 2/29/2026] Staff Fixture: ', '[12:55, 2/30/2024] Staff Fixture: ',
    '[12:55, 13/2/2026] Staff Fixture: ', '[24:00, 12/2/2026] Staff Fixture: ',
    '[12:60, 12/2/2026] Staff Fixture: ', '[2:55, 12/2/2026] Staff Fixture: ',
    '[12:55, 12/2/0000] Staff Fixture: ', '[12:55, 12/2/2026] : '])('preserves but does not interpret invalid header %s', header => {
    const item = analyzeWhatsAppCapture(capture([record('bad', header)]), { sourceSha256: SHA }).records[0];
    expect(item).toMatchObject({ headerStatus: 'invalid', headers: [header], invalidHeaders: [header], displayDate: null, timestamp: { status: 'unavailable' } });
  });

  it('accepts real leap dates and deduplicates equivalent header metadata without losing raw copies', () => {
    const item = record('leap', '[00:00, 2/29/2024] Staff Fixture: ');
    item.headers.push(item.headers[0], '[00:00, 02/29/2024] Staff Fixture:', 'Image');
    const result = analyzeWhatsAppCapture(capture([item]), { sourceSha256: SHA }).records[0];
    expect(result).toMatchObject({ headerStatus: 'dated', displayDate: '2024-02-29', headers: item.headers, unrecognizedHeaders: ['Image'] });
    expect(result.datedHeaders).toHaveLength(3);
  });

  it('does not select a date or author when dated headers conflict or a dated header is invalid', () => {
    for (const header of ['[13:55, 12/2/2026] Staff Fixture: ', '[12:55, 12/3/2026] Staff Fixture: ',
      '[12:55, 12/2/2026] Different Fixture: ', '[99:55, 12/2/2026] Staff Fixture: ']) {
      const item = record();
      item.headers.push(header);
      expect(analyzeWhatsAppCapture(capture([item]), { sourceSha256: SHA }).records[0])
        .toMatchObject({ headerStatus: 'conflicting', displayDate: null, timestamp: { status: 'unavailable' } });
    }
  });

  it('keeps quoted instruction and outcome mentions as review hints, never actions, payments, or completion facts', () => {
    const item = record();
    item.displayedText = 'Quoted earlier message\nHDTNP\nCustomer Fixture\nPayment before fower handover\nDelivered\nFinal sheet\nCurrent reply: was this old list correct?';
    const result = analyzeWhatsAppCapture(capture([item]), { sourceSha256: SHA, verifiedDisplayTimezone: NY });
    expect(result.records[0].candidateSignals).toEqual(['hold-mention', 'collection-mention', 'conditional-payment-mention', 'delivery-outcome-mention', 'sheet-mention']);
    expect(result.records[0]).toMatchObject({ displayedText: item.displayedText, quoteBoundary: 'unknown', autoStagingEligible: false });
    expect(result.records[0].reasons.join(' ')).toMatch(/quotes.*require source-context review/);
    expect(result.summary).toMatchObject({ quoteUnknownRecords: 1, autoStagingEligibleRecords: 0, completeness: 'unverified' });
    expect(result.records[0]).not.toHaveProperty('proposals');
    expect(result.records[0]).not.toHaveProperty('paymentReceived');
  });

  it('uses explicit evidenced timezone changes across DST instead of extending an observed offset', () => {
    const result = analyzeWhatsAppCapture(capture([record('oct', '[13:19, 10/29/2026] Staff Fixture: '),
      record('dec', '[13:19, 12/7/2026] Staff Fixture: ')]), { sourceSha256: SHA, verifiedDisplayTimezone: NY });
    expect(result.records.map(item => item.timestamp)).toEqual([
      { status: 'resolved-minute', precision: 'minute', wallTime: '2026-10-29T13:19', timeZone: NY.timeZone,
        timezoneEvidenceRef: NY.evidenceRef, utcMinute: '2026-10-29T17:19:00.000Z' },
      { status: 'resolved-minute', precision: 'minute', wallTime: '2026-12-07T13:19', timeZone: NY.timeZone,
        timezoneEvidenceRef: NY.evidenceRef, utcMinute: '2026-12-07T18:19:00.000Z' },
    ]);
    expect(result.records.every(item => item.autoStagingEligible === false)).toBe(true);
  });

  it('retains both New York fall-back candidates without choosing one', () => {
    const item = analyzeWhatsAppCapture(capture([record('fold', '[01:30, 11/1/2026] Staff Fixture: ')]),
      { sourceSha256: SHA, verifiedDisplayTimezone: NY }).records[0];
    expect(item.timestamp).toMatchObject({ status: 'ambiguous', candidateUtcMinutes: ['2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z'] });
    expect(item.timestamp.utcMinute).toBeUndefined();
    expect(item.autoStagingEligible).toBe(false);
  });

  it('does not normalize a nonexistent spring-forward time to a different hour', () => {
    const item = analyzeWhatsAppCapture(capture([record('gap', '[02:30, 3/8/2026] Staff Fixture: ')]),
      { sourceSha256: SHA, verifiedDisplayTimezone: NY }).records[0];
    expect(item.timestamp).toMatchObject({ status: 'nonexistent', wallTime: '2026-03-08T02:30', candidateUtcMinutes: [] });
    expect(item.timestamp.utcMinute).toBeUndefined();
  });

  it('also handles half-hour folds and skipped calendar days without assuming a one-hour DST change', () => {
    const fold = analyzeWhatsAppCapture(capture([record('fold', '[01:45, 4/5/2026] Staff Fixture: ')]),
      { sourceSha256: SHA, verifiedDisplayTimezone: { timeZone: 'Australia/Lord_Howe', evidenceRef: 'fixture setting' } }).records[0];
    expect(fold.timestamp).toMatchObject({ status: 'ambiguous', candidateUtcMinutes: ['2026-04-04T14:45:00.000Z', '2026-04-04T15:15:00.000Z'] });
    const gap = analyzeWhatsAppCapture(capture([record('skip', '[12:00, 12/30/2011] Staff Fixture: ')]),
      { sourceSha256: SHA, verifiedDisplayTimezone: { timeZone: 'Pacific/Apia', evidenceRef: 'fixture setting' } }).records[0];
    expect(gap.timestamp).toMatchObject({ status: 'nonexistent', candidateUtcMinutes: [] });
  });

  it.each(['-04:00', 'GMT-4', 'America/Not_A_Zone', 'EST', ''])('rejects unverified offsets or invalid IANA timezone %s', timeZone => {
    expect(() => analyzeWhatsAppCapture(capture(), { sourceSha256: SHA, verifiedDisplayTimezone: { timeZone, evidenceRef: 'fixture' } })).toThrow(/timeZone/);
  });

  it('requires source-byte hash and explicit timezone evidence, not an implicit or guessed mapping', () => {
    expect(() => analyzeWhatsAppCapture(capture(), { sourceSha256: 'filename.json' })).toThrow(/sourceSha256/);
    expect(() => analyzeWhatsAppCapture(capture(), { sourceSha256: SHA, verifiedDisplayTimezone: { timeZone: 'Asia/Kolkata', evidenceRef: '' } })).toThrow(/evidenceRef/);
    const result = analyzeWhatsAppCapture(capture(), { sourceSha256: SHA, verifiedDisplayTimezone: { timeZone: 'Asia/Kolkata', evidenceRef: 'explicit fixture setting' } });
    expect(result.records[0].timestamp.utcMinute).toBe('2026-12-02T07:25:00.000Z');
  });
});
