import { loadConfig } from './config/env.js';
import { PostgresStore } from './database/postgresStore.js';
import { JwksIdentityTokenVerifier } from './providers/auth/identityVerifier.js';
import { GoogleAdmobKeyProvider } from './providers/admob/ssvVerifier.js';
import { createLogger } from './shared/logging/logger.js';
import { createApp } from './app.js';

const config = loadConfig();
const logger = createLogger(config.logLevel);
const store = new PostgresStore(config.databaseUrl, (err) => {
  logger.warn({ errMessage: err.message }, 'Idle database connection lost');
});
const identityVerifier = new JwksIdentityTokenVerifier(config);
const admobKeyProvider = new GoogleAdmobKeyProvider(
  config.admob.verifierKeysUrl,
  config.admob.keysCacheTtlSeconds * 1000,
);

const app = createApp({
  config,
  store,
  identityVerifier,
  admobKeyProvider,
  logger,
});

const server = app.listen(config.port, () => {
  logger.info({ port: config.port, env: config.nodeEnv }, 'Sudoku Quest API started');
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down server');
  setTimeout(() => process.exit(1), 10_000).unref(); // A stuck request must not block a restart.
  server.close(async () => {
    await store.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
