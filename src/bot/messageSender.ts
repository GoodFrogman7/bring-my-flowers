/**
 * Outbound-messaging contract implemented by every transport (Baileys, Twilio,
 * Cloud API, dashboard) so notifiers and schedulers work with any of them.
 */
export interface MessageSender {
  sendMessage(to: string, message: string): Promise<boolean>;
  sendMessageToMultiple(recipients: string[], message: string): Promise<void>;
  isConnected(): boolean;
  /** Send a file (delivery sheet etc.). Optional — Twilio transport lacks it. */
  sendDocument?(to: string, filePath: string, caption?: string): Promise<boolean>;
  /**
   * Send a pre-approved WhatsApp template. Cloud API requires templates for
   * business-initiated messages outside the 24-hour customer-service window.
   */
  sendTemplate?(
    to: string,
    templateName: string,
    languageCode?: string,
    components?: unknown[]
  ): Promise<boolean>;
}

/** Send one message to each recipient, a second apart to stay under transport rate limits. */
export async function sendToEach(sender: MessageSender, recipients: string[], message: string): Promise<void> {
  for (const recipient of recipients) {
    await sender.sendMessage(recipient, message);
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}
