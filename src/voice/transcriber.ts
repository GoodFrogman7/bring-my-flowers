import fetch from 'node-fetch';
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import logger from '../utils/logger';

const execFilePromise = promisify(execFile);

export interface TranscriptionResult {
  text: string;
  language: string;
  confidence: number;
}

export class VoiceTranscriber {
  private whisperModel: string;

  constructor(model: string = 'base') {
    this.whisperModel = model;
  }

  async downloadRecording(recordingUrl: string, outputPath: string): Promise<string> {
    try {
      const response = await fetch(recordingUrl);
      const buffer = await response.buffer();
      fs.writeFileSync(outputPath, buffer);
      logger.info({ path: outputPath }, 'Recording downloaded');
      return outputPath;
    } catch (error) {
      logger.error({ error, url: recordingUrl }, 'Failed to download recording');
      throw error;
    }
  }

  // Failures do not throw: they return a canned message the caller can send as text.
  async transcribe(audioFilePath: string, language?: string): Promise<TranscriptionResult> {
    try {
      // argv, not a shell string: language and model must never be parsed by a shell.
      const args = [audioFilePath, '--model', this.whisperModel, '--output_format', 'txt', '--output_dir', path.dirname(audioFilePath)];
      if (language) args.push('--language', language);
      await execFilePromise('whisper', args);

      // --output_dir puts the transcript beside the audio file, with a .txt extension.
      const txtFile = audioFilePath.replace(/\.[^.]+$/, '.txt');
      const transcript = fs.readFileSync(txtFile, 'utf-8').trim();
      fs.unlinkSync(audioFilePath);
      fs.unlinkSync(txtFile);

      logger.info({ transcript, language }, 'Audio transcribed');
      return {
        text: transcript,
        language: language || 'auto',
        confidence: 0.8
      };
    } catch (error) {
      logger.error({ error }, 'Transcription failed, using fallback');
      return this.fallbackTranscription();
    }
  }

  private fallbackTranscription(): TranscriptionResult {
    return {
      text: "Voice transcription temporarily unavailable. Please send a text message.",
      language: 'en',
      confidence: 0.1
    };
  }

  async transcribeFromUrl(recordingUrl: string, language?: string): Promise<TranscriptionResult> {
    const tempDir = path.join(process.cwd(), 'temp');
    fs.mkdirSync(tempDir, { recursive: true });

    const tempFile = path.join(tempDir, `recording_${Date.now()}.wav`);
    try {
      await this.downloadRecording(recordingUrl, tempFile);
      return await this.transcribe(tempFile, language);
    } catch (error) {
      fs.rmSync(tempFile, { force: true });
      throw error;
    }
  }
}
