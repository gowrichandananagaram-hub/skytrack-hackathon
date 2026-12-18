// server.js — Express server: serves the web pages and the JSON API
const express = require('express');
const path = require('path');
const { randomUUID } = require('crypto');
const store = require('./store');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Active logins: token -> { user, logId }
const sessions = new Map();

// Middleware: checks the login token and, optionally, the role
function auth(...roles) {
  return (req, res, next) => {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    const session = sessions.get(token);
    if (!session) return res.status(401).json({ error: 'Please log in first' });
    if (roles.length && !roles.includes(session.user.role)) {
      return res.status(403).json({ error: 'Your role cannot do this' });
    }
    req.user = session.user;
    req.token = token;
    next();
  };
}

// Wrapper so routes can simply throw errors
const handle = (fn) => (req, res) => {
  try {
    res.json(fn(req) ?? { ok: true });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
};

// ---------- Public ----------
app.get('/api/meta', handle(() => store.meta()));
app.get('/api/track/:pnr', handle(req => store.getTracking(req.params.pnr)));

// ---------- Login ----------
app.post('/api/login', handle(req => {
  const user = store.findUser(req.body.email, req.body.password);
  if (!user) throw store.fail(401, 'Wrong email or password');
  const token = randomUUID();
  const logId = store.addLoginLog(user);
  const safeUser = store.publicUser(user);
  sessions.set(token, { user: safeUser, logId });
  return { token, user: safeUser };
}));

app.get('/api/me', auth(), handle(req => ({ user: req.user })));

app.post('/api/logout', auth(), handle(req => {
  store.endLoginLog(sessions.get(req.token).logId);
  sessions.delete(req.token);
}));

// ---------- Check-in staff ----------
app.get('/api/checkin/:pnr', auth('checkin_staff'), handle(req =>
  store.getCheckinView(req.params.pnr)));

app.post('/api/checkin', auth('checkin_staff'), handle(req =>
  store.checkIn(req.body.pnr, req.user.airport, req.body.count)));

// ---------- Baggage staff ----------
app.post('/api/scan', auth('baggage_staff'), handle(req => ({
  results: store.scanBags(req.body.tags, req.user.airport, req.body.location),
})));

// ---------- Admin ----------
app.get('/api/admin/stats', auth('admin'), handle(() => store.stats()));
app.get('/api/admin/pnrs', auth('admin'), handle(req => store.listPnrs(req.query)));
app.post('/api/admin/pnrs', auth('admin'), handle(req => store.savePnr(req.body)));
app.put('/api/admin/pnrs/:pnr', auth('admin'), handle(req => store.savePnr(req.body, req.params.pnr.toUpperCase())));
app.delete('/api/admin/pnrs/:pnr', auth('admin'), handle(req => store.deletePnr(req.params.pnr)));
app.get('/api/admin/staff', auth('admin'), handle(() => store.listStaff()));
app.post('/api/admin/staff', auth('admin'), handle(req => store.createStaff(req.body)));
app.post('/api/admin/staff/:id/password', auth('admin'), handle(req =>
  store.resetPassword(req.params.id, req.body.password)));
app.delete('/api/admin/staff/:id', auth('admin'), handle(req => store.deleteStaff(req.params.id)));
app.get('/api/admin/logs', auth('admin'), handle(() => store.listLogs()));

app.listen(PORT, () => {
  console.log(`SkyTrack running at http://localhost:${PORT}`);
  console.log(`Staff portal: http://localhost:${PORT}/staff.html`);
});
