/** No credentials, DB, model or outbound transport. This module also runs offline. */
import { parseFollowUpList, requiresDispatchReview } from './deliveryFollowUps';
import {dispatchSignals,invalidTag} from './dayLanguage';

export type Stop = { row: number; id: string; name: string; zone: string; slot: string; collect: string };
export type CaseKind = 'Identity' | 'Hold / skip' | 'Payment' | 'Change' | 'Unclear';
export type Check = {
  kind: CaseKind; title: string; detail: string; line: number | null; source: string;
  candidates: Stop[];
};

function key(text: string) {
  return text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
}

function nonemptyLines(raw: string, limit: number) {
  if (raw.length > 150000) throw Error('Paste a smaller excerpt (150,000 characters maximum).');
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length > limit || lines.some(l => l.length > 1000)) {
    throw Error('Split the excerpt into smaller batches. Limit: ' + limit + ' lines, 1,000 characters per line.');
  }
  return lines.map((value, i) => ({value, line: i + 1})).filter(l => l.value.trim());
}

/** Review only the named columns of a de-identified, one-day roster. Fail closed on
 * multiline cells, inconsistent widths and extra data such as delivery addresses. */
export function parseStops(raw: string): Stop[] {
  const [header, ...rows] = nonemptyLines(raw, 2000);
  if (rows.length > 1500) throw Error('Split the route into lists of up to 1,500 stops.');
  if (!header || !rows.length) throw Error('Include the ID and Name headers and at least one stop.');
  const delimiter = header.value.includes('\t') ? '\t' : '|';
  const split = (line: string) => line.split(delimiter).map(s => s.trim());
  const columns = split(header.value).map(key);
  const allowed = ['id','name','zone','time slot','collect'];
  if (!columns.includes('id') || !columns.includes('name') || new Set(columns).size !== columns.length ||
      columns.some(col => !allowed.includes(col))) {
    throw Error('Copy ID and Name once each. Optional: Zone, Time Slot, Collect. Use tabs or | between columns.');
  }
  return rows.map(({value,line}) => {
    const fields = split(value);
    if (fields.length !== columns.length || value.includes('"')) {
      throw Error('Check row ' + line + ': use one row per stop, no quotes, and the same columns as the header.');
    }
    const get = (column: string) => fields[columns.indexOf(column)] ?? '';
    const id = get('id');
    if (id && !/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(id)) throw Error('Use a short ID without spaces on row ' + line + '.');
    if (key(id) === 'id' && key(get('name')) === 'name') throw Error('Remove the repeated header on row ' + line + '.');
    return { row: line, id, name: get('name'), zone: get('zone'), slot: get('time slot'), collect: get('collect') };
  });
}

function intent(text: string): Pick<Check,'kind'|'detail'> {
  const signal=dispatchSignals(text);
  if (signal.reverse)
    return {kind:'Unclear',detail:'This may reverse or negate an instruction. Check the original request and the intended status.'};
  if (signal.hold && signal.payment && !/\bhdtnp\b/i.test(text))
    return {kind:'Unclear',detail:'This mentions both payment and a possible hold. Confirm authorization, receipt and service date with the owner.'};
  if (signal.hold)
    return {kind:'Hold / skip', detail:'Check the affected date and any later restart before packing. Preserve the prepaid visit.'};
  if (requiresDispatchReview(text) || signal.payment)
    return {kind:'Payment', detail:'Check the original instruction and receipt with the owner. A message is not proof of payment.'};
  if (signal.change)
    return {kind:'Change', detail:'Compare the date, slot, recipient and destination with the latest instruction.'};
  return {kind:'Unclear', detail:'Read this line in context. Confirm the meaning with the dispatcher.'};
}

/** Preserve each line, even when the matcher fails. Matching is a navigation
 * aid only: never change a subscription or infer a date from a relative word. */
export function dispatchCheck(roster: string, messages: string) {
  const stops = parseStops(roster);
  const lines = nonemptyLines(messages, 300);
  const cases: Check[] = [];
  const ids = new Map<string,Stop[]>();
  const named = stops.map(stop => {
    if (stop.id) ids.set(stop.id, [...(ids.get(stop.id) ?? []), stop]);
    if (!stop.id || !key(stop.name)) cases.push({
      kind:'Identity', title:'Missing ID or name', line:null, source:'Route row ' + stop.row,
      detail:'Fill in the missing identifier on the source list. Do not guess from another row.', candidates:[stop]
    });
    return {stop, alias:key(stop.name)};
  });
  for (const [id, group] of ids) {
    if (group.length > 1) cases.push({
      kind:'Identity', title:'Repeated ID #' + id, line:null, source:'Route rows ' + group.map(s=>s.row).join(', '),
      detail:'Check whether these are distinct visits. Both rows stay on the source list.', candidates:group
    });
  }
  const entries = parseFollowUpList(messages.replace(/\r\n?/g, '\n'));
  const headings = new Set(entries.map(e => e.sectionLineNumber));
  const listByLine = new Map(entries.map(e => [e.lineNumber,e]));
  for (const {line,value} of lines) {
    if (headings.has(line-1)) continue; // heading is shown with each list item below
    const entry = listByLine.get(line-1);
    const source = (entry ? entry.section + ': ' : '') + value.trim();
    const tags = new Set(Array.from(value.matchAll(/#([a-z0-9][a-z0-9_-]*)/gi), m => m[1]));
    const unknown = invalidTag(value) || [...tags].some(id => !ids.has(id));
    const body = ' ' + key(value.replace(/#[a-z0-9_-]+/gi, ' ')) + ' ';
    const candidates = named.filter(({stop,alias}) => tags.has(stop.id) ||
      (alias && body.includes(' ' + alias + ' '))).map(r => r.stop);
    const unique = candidates.length === 1 && candidates[0].id && ids.get(candidates[0].id)?.length === 1
      && key(candidates[0].name) && !unknown && tags.size <= 1;
    const title = unique ? candidates[0].name : !candidates.length ? 'Not on this list' : 'Verify identity';
    const risk = unique ? intent(source) : {kind:'Identity' as const,
      detail:'No unique route row. Check the ID and service date, including any new or cancelled orders.'};
    cases.push({...risk, source, title, line, candidates});
  }
  return {stops, cases};
}

export type Outcome = 'edit' | 'unchanged';
export interface Decision {outcome: Outcome; reason: string}

/** Positive allowlist. No source text, IDs, names, notes or amounts leave this function. */
export function reviewCounts(check: ReturnType<typeof dispatchCheck>, decisions: Map<number,Decision>, sample: boolean) {
  const outcomes = check.cases.map((_,i) => decisions.get(i)?.outcome);
  const edits = outcomes.filter(o=>o==='edit').length;
  const unchanged = outcomes.filter(o=>o==='unchanged').length;
  return {
    scope: sample ? 'Fictional example' : 'Manual dispatch check',
    stops: check.stops.length, checks: check.cases.length,
    flaggedForEdit: edits, markedUnchanged: unchanged, unresolved: outcomes.length - edits - unchanged
  };
}
