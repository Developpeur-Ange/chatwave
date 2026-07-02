const socket = io();

// --- État local ---
let myId = null;
let myUsername = '';
let contacts = {};       // id -> { id, username, unread, lastMessage }
let activeContactId = null;
let typingTimeout = null;

// --- Éléments DOM ---
const loginScreen = document.getElementById('login-screen');
const loginForm = document.getElementById('login-form');
const usernameInput = document.getElementById('username-input');

const app = document.getElementById('app');
const myAvatar = document.getElementById('my-avatar');
const myUsernameEl = document.getElementById('my-username');

const contactsListEl = document.getElementById('contacts-list');
const searchInput = document.getElementById('search-contacts');

const chatEmpty = document.getElementById('chat-empty');
const chatActive = document.getElementById('chat-active');
const chatAvatar = document.getElementById('chat-avatar');
const chatWithUsername = document.getElementById('chat-with-username');
const chatStatus = document.getElementById('chat-status');

const messagesEl = document.getElementById('messages');
const messageForm = document.getElementById('message-form');
const messageInput = document.getElementById('message-input');

// --- Utilitaires ---
function initials(name) {
  return name.trim().charAt(0).toUpperCase();
}

function formatTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

// --- Connexion ---
loginForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = usernameInput.value.trim();
  if (!name) return;
  myUsername = name;
  socket.emit('user:join', name);
});

socket.on('user:joined', ({ id, users }) => {
  myId = id;
  loginScreen.classList.add('hidden');
  app.classList.remove('hidden');
  myAvatar.textContent = initials(myUsername);
  myUsernameEl.textContent = myUsername;

  users.forEach(u => addContact(u.id, u.username, true));
  renderContacts();
});

socket.on('user:online', ({ id, username }) => {
  addContact(id, username, true);
  renderContacts();
});

socket.on('user:offline', ({ id }) => {
  if (contacts[id]) {
    contacts[id].online = false;
    renderContacts();
    if (activeContactId === id) {
      chatStatus.textContent = 'hors ligne';
      chatStatus.classList.remove('typing');
    }
  }
});

function addContact(id, username, online) {
  if (!contacts[id]) {
    contacts[id] = { id, username, online, unread: 0, lastMessage: '', lastTime: null };
  } else {
    contacts[id].online = online;
  }
}

// --- Rendu de la liste de contacts ---
function renderContacts() {
  const filter = searchInput.value.trim().toLowerCase();
  const list = Object.values(contacts)
    .filter(c => c.username.toLowerCase().includes(filter))
    .sort((a, b) => (b.lastTime || 0) - (a.lastTime || 0));

  if (list.length === 0) {
    contactsListEl.innerHTML = '<div class="empty-contacts">En attente d\'autres utilisateurs en ligne…</div>';
    return;
  }

  contactsListEl.innerHTML = '';
  list.forEach(c => {
    const item = document.createElement('div');
    item.className = 'contact-item' + (c.id === activeContactId ? ' active' : '');
    item.innerHTML = `
      <div class="avatar">${initials(c.username)}</div>
      ${c.online ? '<span class="online-dot"></span>' : ''}
      <div class="contact-info">
        <div class="contact-name">${escapeHtml(c.username)}</div>
        <div class="contact-preview">${escapeHtml(c.lastMessage || (c.online ? 'En ligne' : 'Hors ligne'))}</div>
      </div>
      ${c.unread > 0 ? `<span class="unread-badge">${c.unread}</span>` : ''}
    `;
    item.addEventListener('click', () => openConversation(c.id));
    contactsListEl.appendChild(item);
  });
}

searchInput.addEventListener('input', renderContacts);

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// --- Ouvrir une conversation ---
function openConversation(id) {
  activeContactId = id;
  const contact = contacts[id];
  contact.unread = 0;

  chatEmpty.classList.add('hidden');
  chatActive.classList.remove('hidden');
  chatAvatar.textContent = initials(contact.username);
  chatWithUsername.textContent = contact.username;
  chatStatus.textContent = contact.online ? 'en ligne' : 'hors ligne';
  chatStatus.classList.remove('typing');

  messagesEl.innerHTML = '';
  socket.emit('conversation:load', id);
  renderContacts();
  messageInput.focus();
}

socket.on('conversation:history', ({ withId, messages }) => {
  if (withId !== activeContactId) return;
  messagesEl.innerHTML = '';
  messages.forEach(renderMessage);
  scrollToBottom();
});

// --- Envoi de message ---
messageForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = messageInput.value.trim();
  if (!text || !activeContactId) return;
  socket.emit('message:send', { toId: activeContactId, text });
  messageInput.value = '';
  socket.emit('typing:stop', activeContactId);
});

let isTyping = false;
messageInput.addEventListener('input', () => {
  if (!activeContactId) return;
  if (!isTyping) {
    isTyping = true;
    socket.emit('typing:start', activeContactId);
  }
  clearTimeout(typingTimeout);
  typingTimeout = setTimeout(() => {
    isTyping = false;
    socket.emit('typing:stop', activeContactId);
  }, 1500);
});

// --- Réception de message ---
socket.on('message:sent', (message) => {
  updateContactPreview(message.toId || activeContactId, message.text, message.timestamp);
  if (activeContactId) renderMessage(message);
  scrollToBottom();
});

socket.on('message:receive', (message) => {
  const fromId = message.fromId;
  if (!contacts[fromId]) {
    addContact(fromId, message.fromUsername, true);
  }
  updateContactPreview(fromId, message.text, message.timestamp);

  if (activeContactId === fromId) {
    renderMessage(message);
    scrollToBottom();
  } else {
    contacts[fromId].unread = (contacts[fromId].unread || 0) + 1;
  }
  renderContacts();
});

function updateContactPreview(id, text, time) {
  if (!contacts[id]) return;
  contacts[id].lastMessage = text;
  contacts[id].lastTime = time;
}

// --- Indicateur de saisie ---
socket.on('typing:start', ({ fromId }) => {
  if (fromId === activeContactId) {
    chatStatus.textContent = 'écrit…';
    chatStatus.classList.add('typing');
  }
});

socket.on('typing:stop', ({ fromId }) => {
  if (fromId === activeContactId) {
    const contact = contacts[fromId];
    chatStatus.textContent = contact && contact.online ? 'en ligne' : 'hors ligne';
    chatStatus.classList.remove('typing');
  }
});

// --- Affichage des messages ---
function renderMessage(message) {
  const isOut = message.fromId === myId;
  const row = document.createElement('div');
  row.className = 'msg-row ' + (isOut ? 'out' : 'in');
  row.innerHTML = `
    <div class="bubble">
      ${escapeHtml(message.text)}
      <span class="msg-time">${formatTime(message.timestamp)}</span>
    </div>
  `;
  messagesEl.appendChild(row);
}

function scrollToBottom() {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}
