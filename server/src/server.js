import http from 'http';
import { Server } from 'socket.io';
import app from './app.js';
import connectToDatabase from './config/db.js';
import registerDocumentSocket from './sockets/documentSocket.js';
import { startGuestCleanup } from './utils/guestCleanup.js';

const PORT = process.env.PORT || 3000;

// Log unexpected errors instead of letting them kill the server.
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});

const startServer = async () => {
  await connectToDatabase();
  startGuestCleanup();

  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: process.env.FRONTEND_URL || '*',
      credentials: true,
    },
  });

  // lets REST controllers send live updates (title changes, sharing, deletes)
  app.set('io', io);

  const { flushAll, refreshAccess, documentDeleted } = registerDocumentSocket(io);
  app.set('documentEvents', { refreshAccess, documentDeleted });

  // Render stops the server on every deploy and when it goes to sleep.
  // Save every open document before exiting so no typing is lost.
  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`${signal} received, saving open documents...`);
    try {
      await flushAll();
    } catch (err) {
      console.error('Error while saving on shutdown:', err);
    }
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
};

startServer();