import path from 'path';
import pino from 'pino';
import pretty from 'pino-pretty';
import { createStream } from 'rotating-file-stream';
import config from './config';
import { broadcast, Topic } from './broadcast';

export interface Log {
  level: string;
  message: string;
  timestamp: string;
  err?: { message: string };
}

export const LogDirectory = path.join(config.DATA_DIRECTORY, 'logs');

// Pino crashes on a level it doesn't know, and other names (silly, verbose, http) used to be valid.
const level = config.LOG_LEVEL === 'silly' ? 'trace'
  : config.LOG_LEVEL in pino.levels.values ? config.LOG_LEVEL
  : 'info';

// Only these fields: an axios error also holds the request, with its passwords and tokens.
const serializeError = (err: unknown): object => {
  if (!(err instanceof Error)) return { message: String(err) };
  const { code, response } = err as { code?: string; response?: { status?: number } };
  // The message is empty when a host has several addresses and none of them respond.
  return { type: err.name, message: err.message || code || err.name, code, status: response?.status, stack: err.stack };
};

const logFile = (name: string) => createStream(name, { path: LogDirectory, size: '1M', maxFiles: 1 })
  .on('error', (err: Error) => console.error(`Could not write ${name}:`, err.message));

const readable = (options: pretty.PrettyOptions) => pretty({
  messageKey: 'message',
  timestampKey: 'timestamp',
  translateTime: 'SYS:yyyy-mm-dd HH:MM:ss',
  ...options,
});

declare global {
  var logger: pino.Logger;
}

// Only create it once: every logger opens the log files.
global.logger ??= pino(
  {
    level,
    base: null,
    messageKey: 'message',
    timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
    formatters: { level: label => ({ level: label }) },
    serializers: { err: serializeError },
  },
  pino.multistream([
    { level: 'trace', stream: readable({ colorize: true, sync: true }) },
    { level: 'trace', stream: logFile('combined.ndjson') },
    { level: 'trace', stream: readable({ colorize: false, destination: logFile('combined.log') }) },
    { level: 'error', stream: readable({ colorize: false, destination: logFile('error.log') }) },
    // For anyone watching the Logs page.
    { level: 'trace', stream: { write: (line: string) => { broadcast(line.trim(), Topic.log); } } },
  ])
);

export default global.logger;
