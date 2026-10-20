import fetch from 'node-fetch';
import { todayIST } from '../business/dates';
import logger from '../utils/logger';
import { MessageIntent, ParsedMessage, OllamaResponse } from '../types';

export interface ExtractedOrderItem {
  flowers: string;
  quantity: number | null;
}

export interface ExtractedOrderDetails {
  items: ExtractedOrderItem[];
  /** Bare quantity mentioned with no flower ("make it 10"); null otherwise. */
  quantity: number | null;
  date: string | null;
}

export interface DailySummaryData {
  date: string;
  totalOrders: number;
  deliveredOrders: number;
  canceledOrders: number;
  totalRevenue: number;
  totalCosts: number;
  profit: number;
  inventoryUsed: Array<{ item: string; quantity: number }>;
  inventoryRemaining: Array<{ item: string; quantity: number }>;
}

export interface OrderResponseContext {
  customerMessage: string;
  extractedDetails: Record<string, unknown>;
  availableFlowers?: string[];
  matchedFlower?: string;
  flowerPrice?: number;
  flowerStock?: number;
  error?: string;
}

const longDate = (date: Date) =>
  date.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

function positiveIntOrNull(value: unknown): number | null {
  const n = typeof value === 'string' ? parseInt(value, 10) : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

function trimmedOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * Normalize whatever shape the model returned into ExtractedOrderDetails.
 * Small local models sometimes ignore the schema and answer with the old flat
 * {"flowers", "quantity"} form, so that shape is accepted too.
 */
function coerceExtractedOrder(raw: Record<string, unknown>): ExtractedOrderDetails {
  const items: ExtractedOrderItem[] = [];

  if (Array.isArray(raw.items)) {
    for (const entry of raw.items) {
      if (!entry || typeof entry !== 'object') continue;
      const candidate = entry as Record<string, unknown>;
      const name = trimmedOrNull(candidate.flowers) ?? trimmedOrNull(candidate.flower_type);
      if (name && name.toLowerCase() !== 'null') {
        items.push({ flowers: name, quantity: positiveIntOrNull(candidate.quantity) });
      }
    }
  }

  if (items.length === 0 && typeof raw.flowers === 'string' && raw.flowers.trim() && raw.flowers.toLowerCase() !== 'null') {
    items.push({ flowers: raw.flowers.trim(), quantity: positiveIntOrNull(raw.quantity) });
  }

  return {
    items,
    quantity: items.length === 0 ? positiveIntOrNull(raw.quantity) : null,
    date: typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : null
  };
}

/** Ollama can ignore JSON mode, so fall back to the first {...} block in the prose. */
function parseJsonResponse<T>(response: string): T {
  try {
    return JSON.parse(response) as T;
  } catch {
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('No JSON found in response');
    }
    return JSON.parse(jsonMatch[0]) as T;
  }
}

// Ordered: the first match wins. Subscription wording must beat cancellation
// wording, so "cancel my subscription" never cancels a single order. ORDER is
// the least specific pattern and comes last.
const INTENT_PATTERNS: Array<[RegExp, MessageIntent]> = [
  [/subscri(be|ption)|recurring|standing\s+order|\brec-/, MessageIntent.RECURRING],
  [/no\s+delivery|cancel.*delivery|don'?t\s+(want|need).*delivery|skip\s+today|cancel.*order/, MessageIntent.NO_DELIVERY],
  [/\bevery\s+(day|week|month|sun|mon|tue|wed|thu|fri|sat)|\bdaily\b|\bweekly\b|\bmonthly\b/, MessageIntent.RECURRING],
  [/reschedule|change.*date|deliver\s+(on|tomorrow|next)/, MessageIntent.RESCHEDULE],
  [/status|when\s+(will|is)|where\s+is|do\s+you\s+have|available|what.*time/, MessageIntent.INQUIRY],
  [/(?:^|\s)(i\s+)?want|need|order|send\s+me/, MessageIntent.ORDER]
];

function detectIntent(message: string): MessageIntent {
  const lower = message.toLowerCase();
  const match = INTENT_PATTERNS.find(([pattern]) => pattern.test(lower));
  return match ? match[1] : MessageIntent.UNKNOWN;
}

function fallbackParsedMessage(message: string, customerPhone: string): ParsedMessage {
  return { intent: detectIntent(message), customer_phone: customerPhone, confidence: 0.3 };
}

function basicSummary(data: DailySummaryData): string {
  return `📊 Daily Business Summary - ${data.date}

Orders: ${data.totalOrders} total (${data.deliveredOrders} delivered, ${data.canceledOrders} canceled)
Revenue: ₹${data.totalRevenue.toFixed(2)}
Costs: ₹${data.totalCosts.toFixed(2)}
Profit: ₹${data.profit.toFixed(2)} ${data.profit > 0 ? '💰' : '📉'}

Inventory Used:
${data.inventoryUsed.map(i => `- ${i.item}: ${i.quantity} units`).join('\n')}

Remaining Stock:
${data.inventoryRemaining.map(i => `- ${i.item}: ${i.quantity} units`).join('\n')}`;
}

function orderResponsePrompt(context: OrderResponseContext): string {
  const details = context.extractedDetails;
  switch (context.error) {
    case 'no_match':
      return `Customer asked for: "${details.flowers}"
We don't have that.
Available: ${context.availableFlowers?.join(', ') || 'Roses, Lilies, Tulips'}

Ask naturally which one they'd like instead.`;
    case 'low_stock':
      return `Customer wants: ${details.quantity} ${context.matchedFlower}
Only have: ${context.flowerStock} in stock

Ask naturally if they want the ${context.flowerStock} we have.`;
    case 'missing_quantity':
      return `Customer wants: ${details.flowers || context.matchedFlower}
Didn't mention quantity.

Ask naturally how many they'd like.`;
    case 'missing_date':
      return `Customer wants: ${details.quantity} ${context.matchedFlower}
No delivery date mentioned.

Ask naturally when they want delivery.`;
    default:
      return `Customer said: "${context.customerMessage}"

Respond naturally and helpfully.`;
  }
}

/** fetch that aborts after `timeoutMs`. The timer is cleared as soon as headers arrive. */
async function fetchWithTimeout(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string },
  timeoutMs: number
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export class OllamaClient {
  /** GPU layers to offload; OLLAMA_NUM_GPU=0 forces CPU-only inference. */
  private readonly numGpu: number | undefined;
  /** How long the model stays loaded after a request; -1 pins it forever. */
  private readonly keepAlive: number | string | undefined;

  constructor(
    private readonly endpoint: string,
    private readonly model: string,
    private readonly timeout = 60000
  ) {
    const numGpu = process.env.OLLAMA_NUM_GPU;
    this.numGpu = numGpu ? parseInt(numGpu) : undefined;
    const keepAlive = process.env.OLLAMA_KEEP_ALIVE;
    this.keepAlive = keepAlive ? (/^-?\d+$/.test(keepAlive) ? parseInt(keepAlive) : keepAlive) : undefined;
  }

  /**
   * Loads the model before the first real request. Ollama refuses to load a model
   * when free RAM is below its size, which is common on a busy laptop. Load at
   * startup, while RAM is most likely free, and pin with OLLAMA_KEEP_ALIVE rather
   * than reloading on demand.
   */
  async warmUp(): Promise<boolean> {
    try {
      await this.generate('');
      logger.info({ model: this.model }, 'Ollama model loaded and pinned');
      return true;
    } catch {
      logger.warn({ model: this.model }, 'Ollama warm-up failed — deterministic fallbacks in effect until the model loads');
      return false;
    }
  }

  async generate(prompt: string, systemPrompt?: string, options?: { json?: boolean }): Promise<string> {
    try {
      const response = await fetchWithTimeout(`${this.endpoint}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          prompt,
          system: systemPrompt,
          stream: false,
          // Native JSON mode constrains decoding to valid JSON, which beats scraping JSON out of prose.
          ...(options?.json ? { format: 'json' } : {}),
          ...(this.numGpu !== undefined ? { options: { num_gpu: this.numGpu } } : {}),
          ...(this.keepAlive !== undefined ? { keep_alive: this.keepAlive } : {})
        })
      }, this.timeout);

      if (!response.ok) {
        throw new Error(`Ollama API error: ${response.statusText}`);
      }

      const data: OllamaResponse = await response.json();
      return data.response.trim();
    } catch (error) {
      logger.error({ error, endpoint: this.endpoint }, 'Ollama generate failed');
      throw error;
    }
  }

  /**
   * Extracts order line items and a delivery date from natural language. `items`
   * holds every flower mentioned. `quantity` is only set for a bare quantity with
   * no flower ("make it 10"), so the caller can apply it to an item already under
   * discussion.
   */
  async extractOrderDetails(message: string): Promise<ExtractedOrderDetails> {
    const now = new Date();
    const systemPrompt = `You are an expert at extracting structured data from natural language.
Today's date is ${todayIST(now)} (${longDate(now)}).

Extract flower order details and return ONLY valid JSON. Be smart about:
- Spelling variations (lillies = lilies, rozes = roses)
- Date formats (2nd february 2026, Feb 2, tomorrow, next week)
- Quantities (5, five, a dozen = 12)
- Multiple flowers in one message — one items entry per flower

Convert dates to YYYY-MM-DD format.`;

    const prompt = `Message: "${message}"

Extract:
{
  "items": [{"flowers": "flower type", "quantity": number or null}],
  "quantity": number or null (ONLY for a bare quantity with no flower named),
  "date": "YYYY-MM-DD or null"
}

Examples:
- "I want 5 lillies" → {"items": [{"flowers": "lilies", "quantity": 5}], "quantity": null, "date": null}
- "5 roses and 3 tulips for tomorrow" → {"items": [{"flowers": "roses", "quantity": 5}, {"flowers": "tulips", "quantity": 3}], "quantity": null, "date": "2026-01-11"}
- "Send me roses on 2nd february 2026" → {"items": [{"flowers": "roses", "quantity": null}], "quantity": null, "date": "2026-02-02"}
- "make it 10 instead" → {"items": [], "quantity": 10, "date": null}

Return ONLY JSON:`;

    try {
      const response = await this.generate(prompt, systemPrompt, { json: true });
      logger.info({ response, message }, 'Ollama order extraction response');
      return coerceExtractedOrder(parseJsonResponse<Record<string, unknown>>(response));
    } catch (error) {
      logger.error({ error, message }, 'Failed to extract order details');
      throw error;
    }
  }

  /** Falls back to a fixed question per error type when the model is unreachable. */
  async generateOrderResponse(context: OrderResponseContext): Promise<string> {
    const systemPrompt = `You are a professional flower shop assistant. 
Be brief, friendly, and natural. Keep responses under 40 words.
Today's date: ${longDate(new Date())}`;

    const prompt = orderResponsePrompt(context);
    try {
      return await this.generate(prompt, systemPrompt);
    } catch (error) {
      logger.error({ error, context }, 'AI generation failed');
      if (context.error === 'missing_date') {
        return 'When would you like delivery?';
      }
      if (context.error === 'missing_quantity') {
        return 'How many would you like?';
      }
      return 'How can I help you with your order?';
    }
  }

  async generateOrderConfirmation(orderDetails: {
    orderId: string;
    /** Line items description, e.g. "5 Roses, 3 Lilies" */
    items: string;
    price: number;
    deliveryDate: string;
  }): Promise<string> {
    const systemPrompt = `You are confirming a flower order. Be warm, clear, and concise.
Include all details. Keep under 50 words.`;

    const deliveryDateFormatted = new Date(orderDetails.deliveryDate).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });

    const prompt = `Confirm this order naturally:
- Order ID: ${orderDetails.orderId}
- Flowers: ${orderDetails.items}
- Price: ₹${orderDetails.price}
- Delivery: ${deliveryDateFormatted}

Write a friendly, natural confirmation with all these details.`;

    try {
      return await this.generate(prompt, systemPrompt);
    } catch {
      return `✅ Order Confirmed!

Order ID: ${orderDetails.orderId}
${orderDetails.items}
Price: ₹${orderDetails.price}
Delivery: ${deliveryDateFormatted}

Thank you! 🌸`;
    }
  }

  async classifyMessage(message: string, customerPhone: string): Promise<ParsedMessage> {
    const systemPrompt = `You are a message classifier for a flower delivery business.
Analyze customer messages and extract key information.
Respond ONLY with valid JSON in this exact format:
{
  "intent": "NO_DELIVERY" | "RESCHEDULE" | "INQUIRY" | "ORDER" | "RECURRING" | "UNKNOWN",
  "customer_phone": "phone number",
  "customer_name": "name if mentioned",
  "date": "date if mentioned in YYYY-MM-DD format",
  "reason": "reason if provided",
  "confidence": 0.0 to 1.0
}`;

    const prompt = `Message: "${message}"
Customer Phone: ${customerPhone}

Classify this message and extract information. Common phrases:
- "no delivery", "cancel", "don't deliver" → NO_DELIVERY
- "deliver tomorrow", "change to", "reschedule" → RESCHEDULE
- "status", "when", "do you have" → INQUIRY
- "I want", "order", "send me" (one-off) → ORDER
- "every week", "every Monday", "daily", "monthly", "subscription", "standing order" → RECURRING
- anything mentioning a subscription (pause/cancel/resume it) → RECURRING

Return JSON only:`;

    try {
      const response = await this.generate(prompt, systemPrompt, { json: true });
      const parsed = parseJsonResponse<ParsedMessage>(response);

      if (!parsed.intent || !Object.values(MessageIntent).includes(parsed.intent)) {
        parsed.intent = detectIntent(message);
      }

      parsed.customer_phone = customerPhone;
      parsed.confidence = parsed.confidence || 0.5;

      logger.info({ parsed, originalMessage: message }, 'Message classified');
      return parsed;
    } catch (error) {
      logger.error({ error, message }, 'Failed to classify message');
      return fallbackParsedMessage(message, customerPhone);
    }
  }

  async generateDailySummary(data: DailySummaryData): Promise<string> {
    const systemPrompt = `You are a business analyst. Generate a concise, friendly daily business summary for flower shop owners. 
Use emojis where appropriate. Keep it under 200 words. Focus on key metrics and insights.`;

    const prompt = `Generate a daily business summary for ${data.date}:

Orders: ${data.totalOrders} total (${data.deliveredOrders} delivered, ${data.canceledOrders} canceled)
Revenue: ₹${data.totalRevenue.toFixed(2)}
Costs: ₹${data.totalCosts.toFixed(2)}
Profit: ₹${data.profit.toFixed(2)}

Inventory Used Today:
${data.inventoryUsed.map(i => `- ${i.item}: ${i.quantity} units`).join('\n')}

Remaining Stock:
${data.inventoryRemaining.map(i => `- ${i.item}: ${i.quantity} units`).join('\n')}

Create a friendly summary with insights and recommendations:`;

    try {
      const summary = await this.generate(prompt, systemPrompt);
      logger.info({ date: data.date }, 'Daily summary generated');
      return summary;
    } catch (error) {
      logger.error({ error }, 'Failed to generate daily summary');
      return basicSummary(data);
    }
  }

  async checkHealth(): Promise<boolean> {
    try {
      const response = await fetchWithTimeout(`${this.endpoint}/api/tags`, {}, 5000);
      return response.ok;
    } catch (error) {
      logger.error({ error, endpoint: this.endpoint }, 'Ollama health check failed');
      return false;
    }
  }
}
