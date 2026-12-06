import { createApp } from './app';

const { app, config, poller } = createApp();

const server = app.listen(config.port, () => {
  console.log(`[exitguards-backend] listening on port ${config.port}`);
  if (config.enablePoller) {
    poller.start();
    console.log(
      `[exitguards-backend] reserve poller active (interval=${config.pollIntervalMs}ms, demoWallet=${config.demoWalletPubkey})`
    );
  }
});

function shutdown() {
  poller.stop();
  server.close(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
