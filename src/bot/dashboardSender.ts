import logger from '../utils/logger';
import { MessageSender } from './messageSender';

/**
 * Sender for dashboard-first mode, which has no outbound transport. The shared
 * Q&A and scheduler code still expects a sender, so this one refuses every send
 * rather than letting WhatsApp initialize or transmit by accident.
 */
export class DashboardMessageSender implements MessageSender {
  private connected = true;

  async sendMessage(to: string): Promise<boolean> {
    logger.warn({ to }, 'Dashboard mode has no outbound messaging transport');
    return false;
  }

  async sendMessageToMultiple(recipients: string[]): Promise<void> {
    if (recipients.length > 0) {
      logger.warn({ recipients: recipients.length }, 'Dashboard mode skipped outbound messages');
    }
  }

  isConnected(): boolean {
    return this.connected;
  }

  async disconnect(): Promise<void> {
    this.connected = false;
  }
}
