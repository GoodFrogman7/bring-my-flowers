import { QaToolContext, readQaTool } from './qaTools';

export { validateQaToolCall as validateLocalToolCall } from './qaTools';

export interface LocalToolAnswer {
  answer: string;
  source: string;
  sources?: string[];
  warnings?: string[];
}

const amount = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const money = (value: number) => `₹${amount.format(value)}`;
const count = (n: number, singular: string, plural = singular + 's') => `${n} ${n === 1 ? singular : plural}`;

function label(value: string, maxLength = 80): string {
  const singleLine = value.replace(/\s+/g, ' ').trim();
  return singleLine.length <= maxLength ? singleLine : singleLine.slice(0, maxLength - 1) + '…';
}

function details<T>(rows: T[], format: (row: T) => string, limit = 5, total = rows.length): string[] {
  const shown = rows.slice(0, limit).map(format);
  if (total > shown.length) shown.push(`Showing ${shown.length} of ${total}.`);
  return shown;
}

/** The model chooses a query. All figures and customer details in the reply are rendered from its actual result. */
export function runLocalTool(context: QaToolContext, name: string, input: Record<string, unknown>): LocalToolAnswer {
  const result = readQaTool(context, name, input);
  const limit = typeof input.limit === 'number' ? input.limit : 5;
  switch (result.name) {
    case 'get_delivery_evidence': {
      const evidence = result.data;
      const refs = [...evidence.schedules.rows.slice(0, 5).map(row => row.ref),
        ...evidence.rawFeedback.rows.slice(0, 5).map(row => row.ref),
        ...(evidence.preparation.latestVersion ? [evidence.preparation.latestVersion.ref] : [])];
      const unknown = (value: number | null) => value === null ? 'unavailable' : String(value);
      return {
        answer: [
          `Whole-day stored evidence · ${evidence.date} (not customer- or zone-filtered).`,
          `Raw schedule rows: ${unknown(evidence.schedules.count)}; PLANNED status: ${evidence.schedules.available ? evidence.schedules.byStatus.PLANNED ?? 0 : 'unavailable'}. These include held/closed subscriptions.`,
          `Recorded DELIVERED status: ${evidence.schedules.available ? evidence.schedules.byStatus.DELIVERED ?? 0 : 'unavailable'}. This is database status, not independently verified proof.`,
          `Raw feedback rows: ${unknown(evidence.rawFeedback.count)}; blank outcome rows: ${unknown(evidence.rawFeedback.blankRows)}. Imported rows can be plans or incomplete feedback.`,
          'Verified completed deliveries: unknown. Do not add schedule, feedback, and one-time-order counts.',
          `One-time order records: ${unknown(evidence.oneTimeOrders.count)}; payment status does not establish delivery.`,
          `Saved sheet versions: ${unknown(evidence.preparation.savedVersions)}; pending proposals through this date: ${unknown(evidence.preparation.pendingForDate)}.`,
          evidence.preparation.latestVersion
            ? `Latest saved version: ${evidence.preparation.latestVersion.version} [${evidence.preparation.latestVersion.ref}]. Its presence does not identify it as Pooja’s final sheet or confirm dispatch.`
            : 'Pooja’s final sheet is not established in saved versions; no final-sheet discrepancy comparison can be claimed.',
          ...evidence.schedules.rows.slice(0, 5).map(row => `[${row.ref}] ${label(row.status)} · subscription ${row.subscriptionStatus ?? 'unknown'}${row.customerId ? ` · customer #${label(row.customerId)}` : ''}`),
          ...(evidence.schedules.count !== null && evidence.schedules.count > 5 ? ['Schedule reference examples limited to five; counts cover all records.'] : [])
        ].join('\n'),
        source: `Delivery evidence · ${evidence.date}`, sources: refs, warnings: evidence.warnings
      };
    }
    case 'get_source_freshness': {
      const freshness = result.data;
      return {
        answer: [`Stored-source status as of ${freshness.asOf} (Asia/Kolkata).`,
          `Latest stored chat: ${freshness.groupMessages.latestReceivedAt ?? 'unavailable'}.`,
          `Latest feedback/log date: ${freshness.deliveryLog.latestDate ?? 'unavailable'}.`,
          `Unprocessed messages: ${freshness.groupMessages.pending ?? 'unknown'}; unresolved reviews: ${freshness.unresolvedReviews ?? 'unknown'}.`,
          'These dates do not prove that all messages or final sheets have been received.'
        ].join('\n'),
        source: 'Stored source freshness',
        sources: freshness.groupMessages.latestRef ? [freshness.groupMessages.latestRef] : [], warnings: freshness.warnings
      };
    }
    case 'find_customer': {
      const term = String(input.name).trim();
      const matches = result.data;
      if (!matches.length) return { answer: `No customer found for “${term}”.`, source: 'Customer register' };
      if (matches.length > 1) {
        return {
          answer: [`Several customers match “${term}”. Use a customer ID to look up one record.`,
            ...matches.map(row => `#${label(row.id)} ${label(row.name)}`)].join('\n'),
          source: 'Customer register'
        };
      }
      const row = matches[0];
      const header = `#${label(row.id)} ${label(row.name)}`;
      const sub = row.subscription;
      const balance = `Pending balance ${money(row.amountOwed)}. Active subscriptions only.` +
        (row.inactivePending ? ` Separately, ${money(row.inactivePending)} is marked pending on held or closed subscriptions. Review only.` : '');
      const next = row.nextDelivery ? `Next scheduled delivery ${row.nextDelivery}.` : 'No upcoming active delivery is recorded.';
      let info: string[];
      switch (String(input.field ?? '').trim()) {
        case 'balance': info = [balance]; break;
        case 'next_delivery': info = [next]; break;
        case 'address':
          info = [row.address ? label(row.address, 240) : 'Address missing from the register.', row.zone ? `Zone · ${label(row.zone)}` : ''];
          break;
        case 'restrictions':
          info = row.restrictions.length
            ? [`Recorded flower restrictions · ${row.restrictions.map(flower => label(flower, 60)).slice(0, 15).join(', ')}.`,
                ...(row.restrictions.length > 15 ? [`Showing 15 of ${row.restrictions.length}.`] : [])]
            : ['No flower restrictions are recorded.'];
          break;
        case 'subscription': {
          if (!sub) { info = ['No subscription on record.']; break; }
          const days = [sub.day, sub.day2].filter(Boolean).map(day => label(day)).join(' and ');
          const schedule = sub.frequency === 'BIWEEKLY' ? 'Twice weekly' : 'Weekly';
          info = [`${label(sub.package_name || 'Subscription')} · ${sub.status.toLowerCase()} · ${money(sub.pack_amount)} per cycle.`,
            [schedule, days ? `on ${days}` : '', label(sub.time_slot)].filter(Boolean).join(' ') + '.', next];
          break;
        }
        default:
          info = [sub ? `${label(sub.package_name || 'Subscription')} · ${sub.status.toLowerCase()}.` : 'No subscription on record.', balance, next];
      }
      return { answer: [header, ...info.filter(Boolean)].join('\n'), source: `Customer register · #${label(row.id)}` };
    }
    case 'get_deliveries': {
      const sheet = result.data;
      const scope = sheet.zone ? ` in ${label(sheet.zone)}` : '';
      const source = `Delivery sheet · ${sheet.date}`;
      if (sheet.zone && sheet.count === 0) {
        return { answer: `No delivery-sheet rows match the zone “${label(sheet.zone)}” on ${sheet.date}.`, source };
      }
      const zones = Object.entries(sheet.byZone);
      return {
        answer: [
          `${count(sheet.count, 'delivery', 'deliveries')} on ${sheet.date}${scope}.`,
          `Sheet revenue ${money(sheet.totalRevenue)}. To collect ${money(sheet.totalToCollect)}.`,
          ...(!scope && zones.length > 1 ? [details(zones, ([zone, n]) => `${label(zone)} (${n})`, 8).join(' · ')] : []),
          ...details(sheet.deliveries, row => [`#${label(row.id)} ${label(row.name)}`, label(row.zone), label(row.timeSlot)]
            .filter(Boolean).join(' · '), limit, sheet.count)
        ].join('\n'),
        source
      };
    }
    case 'get_pending_collections': {
      const ledger = result.data;
      const source = 'Pending subscription cycles';
      if (ledger.zone && ledger.customerCount === 0) {
        return { answer: `No active subscription with a pending balance matches the zone “${label(ledger.zone)}”.`, source };
      }
      const scope = ledger.zone ? ` in ${label(ledger.zone)}` : '';
      return {
        answer: [`${money(ledger.totalPending)} pending on active subscriptions${scope} across ${count(ledger.customerCount, 'customer')}.`,
          ...details(ledger.topDebtors, row => `#${label(row.id)} ${label(row.name)} · ${money(row.owed)}`, limit, ledger.customerCount)
        ].join('\n'),
        source
      };
    }
    case 'get_procurement': {
      const sheet = result.data;
      return {
        answer: [`${sheet.date} · Estimated cost of automatically assigned flowers ${money(sheet.estimatedTotal)}.`,
          ...details(sheet.lines, row => `${label(row.flower)} · ${count(row.sticksNeeded, 'stem')}, ${count(row.bunchesToBuy, 'bunch', 'bunches')} · ${money(row.estimatedCost)}`, 10),
          `${count(sheet.manualRows, 'delivery', 'deliveries')} for manual flower assignment.`
        ].join('\n'),
        source: `Procurement sheet · ${sheet.date}`
      };
    }
    case 'get_renewals_due': {
      const rows = result.data;
      return {
        answer: [`${count(rows.length, 'subscription')} on the renewal list as of ${context.today} (previous 21 days).`,
          ...details(rows, row => `#${label(row.customerId)} ${label(row.name)} · ${label(row.package)} · last scheduled ${row.lastDelivery}`)
        ].join('\n'),
        source: `Renewal list · ${context.today}`
      };
    }
    case 'get_review_queue': {
      const queue = result.data;
      return {
        answer: [`${count(queue.unresolvedCount, 'update')} awaiting review. ${count(queue.unprocessedStagedMessages, 'staged update')} awaiting processing.`,
          ...details(queue.unresolvedReviewItems, row => `#${row.id} · ${label(row.escalation_reason || row.message_text, 140)}`, 5, queue.unresolvedCount)
        ].join('\n'),
        source: 'Staff update review queue'
      };
    }
    case 'get_business_overview': {
      const overview = result.data;
      return {
        answer: [
          `${count(overview.today.count, 'delivery', 'deliveries')} on ${overview.today.date} · sheet revenue ${money(overview.today.revenue)}.`,
          `${count(overview.tomorrow.count, 'delivery', 'deliveries')} on ${overview.tomorrow.date} · sheet revenue ${money(overview.tomorrow.revenue)}.`,
          `Pending on active subscriptions ${money(overview.pendingCollectionsTotal)}.`,
          `${count(overview.renewalsDue, 'renewal')} due. ${count(overview.stagedGroupUpdates, 'staged update')} awaiting processing.`
        ].join('\n'),
        source: `Daily business overview · ${context.today}`
      };
    }
    case 'get_shop_policy':
      return result.data;
    case 'get_pack_recipe': {
      const recipes = result.data;
      const source = 'Subscription pack recipes';
      if (!recipes.length) {
        const pack = input.name ? ` for “${label(String(input.name))}”` : '';
        return { answer: `No local pack recipe recorded${pack}. Check the shop’s pack card.`, source };
      }
      if (!input.name) {
        return { answer: [`${count(recipes.length, 'recorded pack recipe')}. Ask for a pack by name for its premium options.`,
          ...details(recipes, row => `${label(row.packageName)} · ${row.seasonalStems} seasonal stems`, 12)].join('\n'), source };
      }
      const recipe = recipes[0];
      const options = details(recipe.premium.groups,
        group => `${group.stems} × (${group.flowers.slice(0, 10).map(flower => label(flower, 40)).join(' or ')})`, 10);
      const rule = recipe.premium.mode === 'combine' ? 'combine the groups' : 'choose one group';
      return {
        answer: [`${label(recipe.packageName)} · ${count(recipe.seasonalStems, 'stem')} in a seasonal week.`,
          `In a premium week, ${rule}.`, ...options].join('\n'), source
      };
    }
  }
}
