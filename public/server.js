const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

// --- État en mémoire ---
// users: socket.id -> { username, id }
const users = {};
// historique des messages par conversation (clé = paire d'utilisateurs triée, ou "general")
const messageHistory = {};

function getConversationKey(userA, userB) {
  return [userA, userB].sort().join('::');
}

function getOnlineUsersList(excludeId) {
  return Object.entries(users)
    .filter(([id]) => id !== excludeId)
    .map(([id, u]) => ({ id, username: u.username }));
}

io.on('connection', (socket) => {
  // --- Connexion d'un utilisateur ---
  socket.on('user:join', (username) => {
    username = (username || '').trim().slice(0, 30);
    if (!username) return;

    users[socket.id] = { username, id: socket.id };

    // Envoie à l'utilisateur la liste des autres utilisateurs en ligne
    socket.emit('user:joined', {
      id: socket.id,
      users: getOnlineUsersList(socket.id)
    });

    // Informe les autres qu'un nouvel utilisateur est en ligne
    socket.broadcast.emit('user:online', { id: socket.id, username });
  });

  // --- Récupérer l'historique d'une conversation ---
  socket.on('conversation:load', (otherId) => {
    const me = users[socket.id];
    const other = users[otherId];
    if (!me || !other) return;
    const key = getConversationKey(socket.id, otherId);
    socket.emit('conversation:history', {
      withId: otherId,
      messages: messageHistory[key] || []
    });
  });

  // --- Envoi d'un message privé ---
  socket.on('message:send', ({ toId, text }) => {
    const from = users[socket.id];
    const to = users[toId];
    if (!from || !to || !text || !text.trim()) return;

    const message = {
      id: Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      fromId: socket.id,
      fromUsername: from.username,
      text: text.trim().slice(0, 2000),
      timestamp: Date.now(),
      status: 'sent'
    };

    const key = getConversationKey(socket.id, toId);
    if (!messageHistory[key]) messageHistory[key] = [];
    messageHistory[key].push(message);

    // Envoie au destinataire (si connecté) et confirme à l'expéditeur
    io.to(toId).emit('message:receive', message);
    socket.emit('message:sent', message);
  });

  // --- Indicateur "en train d'écrire" ---
  socket.on('typing:start', (toId) => {
    const from = users[socket.id];
    if (!from) return;
    io.to(toId).emit('typing:start', { fromId: socket.id });
  });

  socket.on('typing:stop', (toId) => {
    const from = users[socket.id];
    if (!from) return;
    io.to(toId).emit('typing:stop', { fromId: socket.id });
  });

  // --- Déconnexion ---
  socket.on('disconnect', () => {
    const user = users[socket.id];
    if (user) {
      delete users[socket.id];
      socket.broadcast.emit('user:offline', { id: socket.id });
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Serveur de chat lancé sur http://localhost:${PORT}`);
});
