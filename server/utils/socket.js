let io = null;

function initSocket(server) {
  const { Server } = require('socket.io');
  const { corsOrigin } = require('../config/cors');
  // Same origin policy as the REST API (the old hardcoded list rejected the app on any
  // host other than localhost:5173/3000).
  io = new Server(server, {
    cors: { origin: corsOrigin(), credentials: true },
  });

  io.on('connection', (socket) => {
    console.log(`[Socket.io] Client connected: ${socket.id}`);
    socket.on('disconnect', () => {
      console.log(`[Socket.io] Client disconnected: ${socket.id}`);
    });
  });

  return io;
}

function emitAlert(alert) {
  if (io) {
    io.emit('alert:new', alert);
  }
}

function emitSurveySummary(payload) {
  if (io) {
    io.emit('survey:summary', payload);
  }
}

function emitNewReview(payload) {
  if (io) {
    io.emit('review:new', payload);
  }
}

function emitReviewProcessed(payload) {
  if (io) {
    io.emit('review:processed', payload);
  }
}

function getIO() {
  return io;
}

module.exports = { initSocket, emitAlert, emitSurveySummary, emitNewReview, emitReviewProcessed, getIO };
