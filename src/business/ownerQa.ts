import { LocalOllama } from '../llm/localOllama';
import { Config } from '../types';
import { envFlag } from '../utils/config';
import logger from '../utils/logger';

interface OwnerQa {
  localModel?: LocalOllama;
  provider?: never;
  description: string;
}

/** Owner chat can use Ollama independently of model-assisted intake. */
export function createOwnerQa(ollama: Config['ollama'], env: NodeJS.ProcessEnv = process.env): OwnerQa {
  const explicit = env.LLM_PROVIDER?.trim().toLowerCase();
  // Existing installations that explicitly disabled Ollama keep their tools-only setup.
  const legacyToolsOnly = env.BUSINESS_USE_OLLAMA !== undefined && !envFlag(env.BUSINESS_USE_OLLAMA);
  const selected = explicit || (legacyToolsOnly ? 'tools' : 'ollama');
  if (selected === 'ollama') {
    try {
      return {
        localModel: new LocalOllama(ollama.endpoint, ollama.model),
        description: `Local Ollama · ${ollama.model}`
      };
    } catch {
      logger.warn('Check OLLAMA_ENDPOINT and OLLAMA_MODEL. Owner chat is using local tools.');
      return { description: 'Local tools · check Ollama settings' };
    }
  }
  if (selected === 'anthropic' || selected === 'openai') {
    return { description: 'Local tools · hosted owner chat disabled' };
  } else if (selected !== 'tools') {
    logger.warn('Unknown LLM_PROVIDER. Choose ollama or tools. Using local tools.');
  }
  return { description: 'Local read-only tools' };
}
