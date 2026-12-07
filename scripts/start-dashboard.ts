/**
 * Dev-only dashboard launcher. Production uses business mode (src/index.ts),
 * which starts the dashboard alongside the bot — do not run both on port 8787.
 */
import 'dotenv/config';
import { MessageSender } from '../src/bot/messageSender';
import { openDb } from '../src/business/db';
import { GroupAssistant } from '../src/business/groupAssistant';
import { startDashboard } from '../src/dashboard/dashboard';
import { createOwnerQa } from '../src/business/ownerQa';
import { loadConfig } from '../src/utils/config';

class StubSender implements MessageSender {
  async sendMessage(): Promise<boolean> { return true; }
  async sendMessageToMultiple(): Promise<void> {}
  isConnected(): boolean { return true; }
}

const port = parseInt(process.env.DASHBOARD_PORT || '8787', 10);
const dbPath = process.env.BUSINESS_DB || './data/business.db';
const config = loadConfig();
const db = openDb(dbPath);
const { description: qaMode, ...ownerQa } = createOwnerQa(config.ollama);
const assistant = new GroupAssistant({
  db,
  sender: new StubSender(),
  groupJid: 'dashboard-local',
  ...ownerQa,
  delSheetDir: './data'
});

const server = startDashboard({
  db,
  answer: (question, today) => assistant.answer(question, today),
  answerDetailed: (question, today, history) => assistant.answerDetailed(question, today, history),
  port,
  delSheetDir: './data',
  qaMode
});

console.log(`Dashboard: http://localhost:${port}`);
console.log('Press Ctrl+C to stop.');

process.on('SIGINT', () => {
  server.close();
  db.close();
  process.exit(0);
});
