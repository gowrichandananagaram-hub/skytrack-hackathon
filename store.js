// store.js — the "database" (kept in memory) and all baggage rules.
// Everything resets when the server restarts, which is perfect for a demo.
const { randomUUID } = require('crypto');

const AIRPORTS = {
  MAA: 'Chennai', BLR: 'Bengaluru', HYD: 'Hyderabad',
  DEL: 'Delhi', BOM: 'Mumbai', CCU: 'Kolkata',
};

// Checkpoints baggage staff can pick from
const LOCATIONS = [
  { key: 'security', label: 'Security Screening' },
  { key: 'sorting', label: 'Sorting Area' },
  { key: 'loading', label: 'Loading Bay' },
  { key: 'arrival', label: 'Arrival Unloading' },
  { key: 'carousel', label: 'Baggage Carousel' },
  { key: 'collected', label: 'Passenger Collected' },
];

// Which status each checkpoint produces
// ("sorting" becomes "transfer_sorting" at a transit airport; see scanOne)
const LOCATION_STATUS = {
  security: 'screening', sorting: 'sorting', loading: 'loaded',
  arrival: 'unloaded', carousel: 'carousel', collected: 'collected',
};

const LABELS = {
  checked_in: 'Checked in', screening: 'Security screening', sorting: 'Sorting area',
  transfer_sorting: 'Transfer sorting', loaded: 'Loaded onto aircraft',
  unloaded: 'Unloaded', carousel: 'On baggage carousel', collected: 'Collected by passenger',
};

// ---------- Mock data (demo seeds) ----------
let pnrs = [
  { pnr: 'SKYIND001', name: 'Arjun Mehta', flight: '6E-101', route: ['MAA', 'DEL'], checkinStatus: 'not_checked_in' },
  { pnr: 'SKYIND002', name: 'Priya Nair', flight: 'AI-202', route: ['BLR', 'BOM'], checkinStatus: 'not_checked_in' },
  { pnr: 'SKYIND003', name: 'Rahul Sharma', flight: 'UK-303', route: ['MAA', 'BLR', 'DEL'], checkinStatus: 'not_checked_in' },
  { pnr: 'SKYIND004', name: 'Sneha Reddy', flight: 'SG-404', route: ['HYD', 'DEL'], checkinStatus: 'not_checked_in' },
  { pnr: 'SKYIND005', name: 'Vikram Rao', flight: 'AI-505', route: ['DEL', 'BOM', 'CCU'], checkinStatus: 'not_checked_in' },
];

// Demo passwords are plain text on purpose. Hash them (e.g. bcrypt) before any real use.
let users = [
  { id: 'u1', name: 'System Admin', email: 'admin@skytrack.in', password: 'skytrack@123', role: 'admin', airport: null, mobile: '' },
  { id: 'u2', name: 'Check-in Desk MAA', email: 'checkin.maa@skytrack.in', password: 'checkin@123', role: 'checkin_staff', airport: 'MAA', mobile: '' },
  { id: 'u3', name: 'Baggage Staff MAA', email: 'baggage.maa@skytrack.in', password: 'baggage@123', role: 'baggage_staff', airport: 'MAA', mobile: '' },
  { id: 'u4', name: 'Baggage Staff BLR', email: 'baggage.blr@skytrack.in', password: 'baggage@123', role: 'baggage_staff', airport: 'BLR', mobile: '' },
  { id: 'u5', name: 'Baggage Staff DEL', email: 'baggage.del@skytrack.in', password: 'baggage@123', role: 'baggage_staff', airport: 'DEL', mobile: '' },
];

let bags = [];        // each bag: { tag, pnr, status, location, history: [{status, airport, time}] }
let bagCounter = 0;   // tags look like SKY000001, SKY000002, ...
let loginLogs = [];   // staff login activity
let idCounter = 10;

// ---------- Helpers ----------
function now() { return new Date().toISOString(); }

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

function findPnr(code) {
  return pnrs.find(p => p.pnr === String(code || '').trim().toUpperCase());
}

function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, role: u.role, airport: u.airport, mobile: u.mobile };
}

// ---------- Route rules ----------
// Builds the full ordered list of steps a bag must pass through on this route.
// Example MAA -> BLR -> DEL gives 10 steps: checked_in, screening, sorting, loaded (MAA),
// unloaded, transfer_sorting, loaded (BLR), unloaded, carousel, collected (DEL).
function expectedSteps(route) {
  const origin = route[0];
  const steps = [
    { status: 'checked_in', airport: origin },
    { status: 'screening', airport: origin },
    { status: 'sorting', airport: origin },
    { status: 'loaded', airport: origin },
  ];
  route.slice(1).forEach((airport, i, arr) => {
    const isDestination = i === arr.length - 1;
    steps.push({ status: 'unloaded', airport });
    if (isDestination) {
      steps.push({ status: 'carousel', airport }, { status: 'collected', airport });
    } else {
      steps.push({ status: 'transfer_sorting', airport }, { status: 'loaded', airport });
    }
  });
  return steps;
}

// ---------- Passenger tracking ----------
function getTracking(code) {
  const p = findPnr(code);
  if (!p) throw fail(404, 'PNR not found');
  return {
    ...p,
    journey: p.route.length > 2 ? 'Connecting' : 'Direct',
    bags: bags
      .filter(b => b.pnr === p.pnr)
      .map(b => ({ tag: b.tag, status: b.status, location: b.location, history: b.history })),
  };
}

// ---------- Check-in ----------
function getCheckinView(code) {
  const p = findPnr(code);
  if (!p) throw fail(404, 'PNR not found');
  return { ...p, bags: bags.filter(b => b.pnr === p.pnr) };
}

function checkIn(code, airport, count) {
  const p = findPnr(code);
  if (!p) throw fail(404, 'PNR not found');
  if (p.route[0] !== airport) {
    throw fail(400, `Passenger departs from ${p.route[0]}. Check-in is not allowed at ${airport}.`);
  }
  const n = Math.min(Math.max(parseInt(count, 10) || 1, 1), 5);
  for (let i = 0; i < n; i++) {
    bagCounter++;
    bags.push({
      tag: 'SKY' + String(bagCounter).padStart(6, '0'),
      pnr: p.pnr,
      status: 'checked_in',
      location: airport,
      history: [{ status: 'checked_in', airport, time: now() }],
    });
  }
  p.checkinStatus = 'checked_in';
  return getCheckinView(p.pnr);
}

// ---------- Baggage scanning ----------
// Returns one result per tag, so bulk scanning can show each outcome.
function scanBags(tags, airport, location) {
  if (!LOCATION_STATUS[location]) throw fail(400, 'Pick a valid operational location');
  const list = (Array.isArray(tags) ? tags : [tags])
    .map(t => String(t || '').trim().toUpperCase())
    .filter(Boolean);
  if (!list.length) throw fail(400, 'No baggage tags were scanned');
  return list.map(tag => scanOne(tag, airport, location));
}

function scanOne(tag, airport, location) {
  const bag = bags.find(b => b.tag === tag);
  if (!bag) return { tag, ok: false, message: 'Tag not found' };

  const route = findPnr(bag.pnr).route;
  if (!route.includes(airport)) {
    return { tag, ok: false, message: `${airport} is not on this bag's route (${route.join(' → ')})` };
  }

  // Sorting means "sorting area" at the origin and "transfer sorting" at a transit airport
  let status = LOCATION_STATUS[location];
  if (location === 'sorting' && airport !== route[0]) status = 'transfer_sorting';

  // Duplicate prevention: same tag + same airport + same status
  if (bag.history.some(h => h.status === status && h.airport === airport)) {
    return { tag, ok: false, message: `Duplicate scan: already ${LABELS[status]} at ${airport}` };
  }

  // Only the next step in the route is allowed
  const next = expectedSteps(route)[bag.history.length];
  if (!next) return { tag, ok: false, message: 'Journey already complete' };
  if (next.airport !== airport) {
    return { tag, ok: false, message: `Cannot skip ahead: this bag must be processed at ${next.airport} first` };
  }
  if (next.status !== status) {
    return { tag, ok: false, message: `Wrong step: expected "${LABELS[next.status]}" at ${next.airport}` };
  }

  bag.history.push({ status, airport, time: now() });
  bag.status = status;
  bag.location = airport;
  return { tag, ok: true, message: `${LABELS[status]} at ${airport}` };
}

// ---------- Admin: dashboard ----------
function stats() {
  const checkedIn = pnrs.filter(p => p.checkinStatus === 'checked_in').length;
  return {
    totalPnrs: pnrs.length,
    checkedIn,
    pending: pnrs.length - checkedIn,
    totalBags: bags.length,
    collected: bags.filter(b => b.status === 'collected').length,
  };
}

// ---------- Admin: PNR records ----------
function listPnrs({ q = '', page = 1, limit = 10 } = {}) {
  const term = String(q).trim().toUpperCase();
  const filtered = pnrs.filter(p =>
    !term || p.pnr.includes(term) || p.name.toUpperCase().includes(term));
  const perPage = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 100);
  const pages = Math.max(1, Math.ceil(filtered.length / perPage));
  const current = Math.min(Math.max(parseInt(page, 10) || 1, 1), pages);
  return {
    items: filtered.slice((current - 1) * perPage, current * perPage),
    total: filtered.length,
    page: current,
    pages,
  };
}

// Used for both add (no oldCode) and edit (oldCode = the PNR being edited)
function savePnr(body, oldCode) {
  const pnr = String(body.pnr || '').trim().toUpperCase();
  const name = String(body.name || '').trim();
  const flight = String(body.flight || '').trim().toUpperCase();
  const route = Array.isArray(body.route)
    ? body.route
    : String(body.route || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);

  if (!pnr || !name || !flight) throw fail(400, 'PNR, name and flight are required');
  if (route.length < 2) throw fail(400, 'Route needs at least two airports');
  if (route.some(a => !AIRPORTS[a])) throw fail(400, 'Unknown airport in route');
  if (new Set(route).size !== route.length) throw fail(400, 'Route cannot repeat an airport');
  if (pnrs.some(p => p.pnr === pnr && p.pnr !== oldCode)) throw fail(400, 'That PNR already exists');

  if (oldCode) {
    const p = findPnr(oldCode);
    if (!p) throw fail(404, 'PNR not found');
    Object.assign(p, { pnr, name, flight, route });
    bags.forEach(b => { if (b.pnr === oldCode) b.pnr = pnr; }); // keep bags linked
    return p;
  }

  const p = { pnr, name, flight, route, checkinStatus: 'not_checked_in' };
  pnrs.push(p);
  return p;
}

function deletePnr(code) {
  if (!findPnr(code)) throw fail(404, 'PNR not found');
  const target = String(code).toUpperCase();
  pnrs = pnrs.filter(p => p.pnr !== target);
  bags = bags.filter(b => b.pnr !== target);
  return { ok: true };
}

// ---------- Admin: staff accounts ----------
function listStaff() {
  return users.map(publicUser);
}

function createStaff(body) {
  const email = String(body.email || '').trim().toLowerCase();
  const role = body.role;
  if (!body.name || !email || !body.password) throw fail(400, 'Name, email and password are required');
  if (!['checkin_staff', 'baggage_staff', 'admin'].includes(role)) throw fail(400, 'Invalid role');
  if (role !== 'admin' && !AIRPORTS[body.airport]) throw fail(400, 'Pick an airport for this staff member');
  if (users.some(u => u.email === email)) throw fail(400, 'Email already exists');

  const user = {
    id: 'u' + (++idCounter),
    name: String(body.name).trim(),
    email,
    password: body.password,
    role,
    airport: role === 'admin' ? null : body.airport,
    mobile: body.mobile || '',
  };
  users.push(user);
  return publicUser(user);
}

function resetPassword(id, password) {
  const u = users.find(x => x.id === id);
  if (!u) throw fail(404, 'Staff not found');
  if (!password || password.length < 6) throw fail(400, 'Password must be at least 6 characters');
  u.password = password;
  return { ok: true };
}

function deleteStaff(id) {
  users = users.filter(u => u.id !== id);
  return { ok: true };
}

// ---------- Login and activity logs ----------
function findUser(email, password) {
  const e = String(email || '').trim().toLowerCase();
  return users.find(u => u.email === e && u.password === password);
}

function addLoginLog(user) {
  const log = {
    id: randomUUID(),
    staffId: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    airport: user.airport,
    loginTime: now(),
    logoutTime: null,
    sessionStatus: 'active',
  };
  loginLogs.push(log);
  return log.id;
}

function endLoginLog(logId) {
  const log = loginLogs.find(l => l.id === logId);
  if (log) {
    log.logoutTime = now();
    log.sessionStatus = 'ended';
  }
}

function listLogs() {
  return [...loginLogs].reverse(); // newest first
}

function meta() {
  return { airports: AIRPORTS, locations: LOCATIONS, labels: LABELS };
}

module.exports = {
  fail, meta, getTracking, getCheckinView, checkIn, scanBags, stats,
  listPnrs, savePnr, deletePnr, listStaff, createStaff, resetPassword, deleteStaff,
  findUser, publicUser, addLoginLog, endLoginLog, listLogs,
};
