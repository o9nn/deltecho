#!/usr/bin/env node
/**
 * Deep Tree Echo Orchestrator Daemon
 *
 * This is the main entry point for running the orchestrator as a standalone daemon.
 * It initializes all services and handles graceful shutdown.
 *
 * Usage:
 *   npx deep-tree-echo-daemon
 *   node dist/bin/daemon.js
 *
 * Environment variables are documented in .env.example.
 */

import '../load-env.js';
import { configFromEnv } from '../config-from-env.js';
import { Orchestrator } from '../orchestrator.js';
import { getLogger } from 'deep-tree-echo-core';

const log = getLogger('deep-tree-echo-orchestrator/daemon');

// Main daemon class
class Daemon {
  private orchestrator: Orchestrator;
  private shutdownInProgress = false;

  constructor() {
    this.orchestrator = new Orchestrator(configFromEnv());
  }

  async start(): Promise<void> {
    log.info('=========================================');
    log.info('   Deep Tree Echo Orchestrator Daemon');
    log.info('=========================================');
    log.info('');
    log.info('Starting orchestrator...');

    // Setup signal handlers
    this.setupSignalHandlers();

    // Start the orchestrator
    await this.orchestrator.start();

    log.info('');
    log.info('Daemon running. Press Ctrl+C to stop.');
    log.info('');
    log.info('Services:');
    log.info(`  - IPC Server: ${this.orchestrator.isRunning() ? 'Active' : 'Inactive'}`);
    log.info(
      `  - DeltaChat: ${this.orchestrator.getDeltaChatInterface()?.isConnected() ? 'Connected' : 'Waiting'}`
    );
    log.info(
      `  - Dovecot: ${this.orchestrator.getDovecotInterface()?.isRunning() ? 'Running' : 'Inactive'}`
    );
    log.info(
      `  - Dove9 Cognitive OS: ${this.orchestrator.getDove9Integration() ? 'Active' : 'Inactive'}`
    );
    log.info(
      `  - Autonomy Pipeline: ${this.orchestrator.getAutonomyPipeline()?.isRunning() ? 'Active' : 'Inactive'}`
    );
    const coreSelf = this.orchestrator.getAutonomyPipeline()?.getCoreSelfEngine();
    log.info(
      `  - CoreSelf Engine: ${coreSelf ? `Active (Stage: ${coreSelf.getIdentity().getStage()}, Lucy: ${coreSelf.getLucy().isHealthy() ? 'ONLINE' : 'OFFLINE'})` : 'Inactive'}`
    );
    log.info(
      `  - Echobeats: ${this.orchestrator.getAutonomyPipeline()?.isRunning() ? 'Active' : 'Inactive'}`
    );
    log.info(
      `  - Autonomy Bridge: ${this.orchestrator.getAutonomyBridge() ? 'Active (CoreSelf → Live)' : 'Inactive'}`
    );
    log.info('');
  }

  private setupSignalHandlers(): void {
    // Handle SIGINT (Ctrl+C)
    process.on('SIGINT', () => {
      log.info('Received SIGINT signal');
      void this.shutdown();
    });

    // Handle SIGTERM
    process.on('SIGTERM', () => {
      log.info('Received SIGTERM signal');
      void this.shutdown();
    });

    // Handle uncaught exceptions
    process.on('uncaughtException', (error) => {
      log.error('Uncaught exception:', error);
      void this.shutdown(1);
    });

    // Handle unhandled promise rejections
    process.on('unhandledRejection', (reason, promise) => {
      log.error('Unhandled rejection at:', promise, 'reason:', reason);
    });
  }

  private async shutdown(exitCode = 0): Promise<void> {
    if (this.shutdownInProgress) {
      log.warn('Shutdown already in progress...');
      return;
    }

    this.shutdownInProgress = true;
    log.info('Initiating graceful shutdown...');

    try {
      await this.orchestrator.stop();
      log.info('Shutdown complete');
      process.exit(exitCode);
    } catch (error) {
      log.error('Error during shutdown:', error);
      process.exit(1);
    }
  }
}

// Run the daemon
async function main(): Promise<void> {
  try {
    await new Daemon().start();
  } catch (error) {
    log.error('Failed to start daemon:', error);
    process.exit(1);
  }
}

void main();
