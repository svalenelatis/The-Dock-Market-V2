'use strict';

const { createChildLogger } = require('./logger');

const lifecycleLogger = createChildLogger('lifecycle');

/**
 * Logs application startup information at "info" level.
 * Includes port number, Node.js version, and NODE_ENV.
 * @param {number|string} port - The port the server is listening on
 */
function logStartup(port) {
  lifecycleLogger.info({
    port,
    nodeVersion: process.version,
    nodeEnv: process.env.NODE_ENV || 'development',
  }, 'Application started');
}

/**
 * Logs missing environment variable names at "fatal" level and exits the process.
 * @param {string[]} vars - Array of missing environment variable names
 */
function logMissingEnvVars(vars) {
  lifecycleLogger.fatal({
    missingVars: vars,
  }, 'Missing required environment variables');
  process.exit(1);
}

/** Max time to wait for an in-flight game job before exiting anyway. */
const JOB_DRAIN_TIMEOUT_MS = 30000;

/**
 * Wait for in-flight game jobs (see lib/jobLock.js) to finish, up to a timeout.
 * Exiting mid-job leaves partially written game state.
 * @param {number} timeoutMs
 * @returns {Promise<boolean>} true if jobs drained, false on timeout
 */
async function drainJobs(timeoutMs) {
  const { whenIdle, getState } = require('./jobLock');
  const state = getState();
  if (!state.running && state.pending === 0) return true;

  lifecycleLogger.info(state, 'Waiting for in-flight game jobs to finish before shutdown');
  let timer;
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  const drained = await Promise.race([whenIdle().then(() => true), timedOut]);
  clearTimeout(timer);

  if (drained) {
    lifecycleLogger.info('In-flight game jobs finished');
  } else {
    lifecycleLogger.error({ ...getState(), timeoutMs }, 'Timed out waiting for game jobs; exiting mid-job');
  }
  return drained;
}

/**
 * Registers SIGTERM and SIGINT handlers for graceful shutdown.
 * On signal: stops the cron scheduler, waits (up to 30s) for any running game
 * job to finish, then flushes the logger with a 5-second timeout and exits
 * 0 on successful flush, 1 on timeout.
 * @param {import('pino').Logger} logger - The root pino logger instance to flush
 */
function setupGracefulShutdown(logger) {
  let shuttingDown = false;

  const handleSignal = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    lifecycleLogger.info({ signal }, `Received ${signal}, shutting down gracefully`);

    // Stop cron scheduler so no new jobs start
    try {
      const { stopAll } = require('./scheduler');
      stopAll();
    } catch { /* scheduler may not be loaded */ }

    // Let any running job finish its writes
    try {
      await drainJobs(JOB_DRAIN_TIMEOUT_MS);
    } catch (err) {
      lifecycleLogger.error({ err }, 'Error while waiting for game jobs');
    }

    const timeout = setTimeout(() => {
      process.exit(1);
    }, 5000);

    // Prevent the timeout from keeping the process alive if flush completes
    if (timeout.unref) {
      timeout.unref();
    }

    logger.flush((err) => {
      clearTimeout(timeout);
      if (err) {
        process.exit(1);
      }
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => handleSignal('SIGTERM'));
  process.on('SIGINT', () => handleSignal('SIGINT'));
}

module.exports = {
  logStartup,
  logMissingEnvVars,
  setupGracefulShutdown,
  drainJobs,
};
