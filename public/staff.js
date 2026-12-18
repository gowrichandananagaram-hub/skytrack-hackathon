// staff.js — staff portal: check-in desk, baggage scanning, and admin tools

let meta = null;          // airports, locations and labels from the server
let user = null;          // the logged-in staff member
let lock = null;          // scanning session lock: { location }
let editingItem = null;   // PNR record being edited (null = adding a new one)
let pnrItems = [];        // current page of PNR records
let pnrQuery = '';
let pnrPage = 1;
let pnrLimit = 5;

const $ = (id) => document.getElementById(id);
const show = (html) => { $('view').innerHTML = html; };
const fmt = (iso) => (iso ? new Date(iso).toLocaleString() : '—');
const airportLabel = (code) => `${code} (${meta.airports[code]})`;

// Which tabs each role can see, and which function draws each tab
const TABS = {
  checkin_staff: [['checkin', 'Check-in']],
  baggage_staff: [['scan', 'Baggage scan']],
  admin: [['dash', 'Dashboard'], ['pnrs', 'PNR records'], ['staff', 'Staff'], ['logs', 'Staff logs']],
};
const VIEWS = {
  checkin: viewCheckin, scan: viewScan,
  dash: viewDashboard, pnrs: viewPnrs, staff: viewStaff, logs: viewLogs,
};

// ---------- Boot and login ----------
async function boot() {
  meta = await API.get('/api/meta');
  $('loginForm').onsubmit = onLogin;
  $('logoutBtn').onclick = onLogout;
  $('tabs').onclick = (e) => { if (e.target.dataset.tab) showTab(e.target.dataset.tab); };

  // Stay logged in after a page refresh
  if (API.token()) {
    try {
      startSession((await API.get('/api/me')).user);
    } catch {
      localStorage.removeItem('skytrack_token');
    }
  }
}

async function onLogin(e) {
  e.preventDefault();
  $('loginMsg').textContent = '';
  try {
    const d = await API.post('/api/login', { email: $('email').value, password: $('password').value });
    localStorage.setItem('skytrack_token', d.token);
    startSession(d.user);
  } catch (err) {
    $('loginMsg').textContent = err.message;
  }
}

async function onLogout() {
  try { await API.post('/api/logout'); } catch { /* ignore */ }
  localStorage.removeItem('skytrack_token');
  location.reload();
}

function startSession(u) {
  user = u;
  $('loginView').classList.add('hidden');
  $('logoutBtn').classList.remove('hidden');
  $('whoami').textContent = `${u.name} · ${u.role.replace('_', ' ')}${u.airport ? ' · ' + u.airport : ''}`;
  $('tabs').innerHTML = TABS[u.role].map(([id, label]) => `<button data-tab="${id}">${label}</button>`).join('');
  $('tabs').classList.remove('hidden');
  showTab(TABS[u.role][0][0]);
}

function showTab(tab) {
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $('view').onclick = null; // each view sets its own click handler if it needs one
  VIEWS[tab]();
}

// ---------- Check-in desk ----------
function viewCheckin() {
  show(`
    <div class="card">
      <h2>Check-in desk · ${esc(user.airport)}</h2>
      <div class="row">
        <input id="ciPnr" placeholder="Enter PNR, e.g. SKYIND003">
        <button id="ciFind">Find passenger</button>
      </div>
      <div id="ciBody"></div>
    </div>`);
  $('ciFind').onclick = loadCheckin;
}

async function loadCheckin() {
  const pnr = $('ciPnr').value.trim().toUpperCase();
  try {
    const p = await API.get('/api/checkin/' + encodeURIComponent(pnr));
    const canCheckIn = p.route[0] === user.airport;

    $('ciBody').innerHTML = `
      <div class="info">
        <b>${esc(p.name)}</b> · ${esc(p.flight)} · PNR ${esc(p.pnr)}<br>
        Route: ${p.route.map(airportLabel).join(' → ')}
        <span class="pill">${esc(p.checkinStatus.replace(/_/g, ' '))}</span>
      </div>
      ${canCheckIn
        ? `<div class="row">
             <label>Bags <input id="ciCount" type="number" min="1" max="5" value="1" style="max-width:90px"></label>
             <button id="ciRegister">Register bags</button>
           </div>`
        : `<div class="alert">This passenger departs from ${esc(p.route[0])}. Check-in is only allowed there.</div>`}
      <h3>Baggage tags</h3>
      ${tagCards(p.bags)}`;

    if (canCheckIn) $('ciRegister').onclick = () => registerBags(p.pnr);
    drawBarcodes($('ciBody'));
  } catch (err) {
    $('ciBody').innerHTML = `<div class="alert">${esc(err.message)}</div>`;
  }
}

async function registerBags(pnr) {
  try {
    await API.post('/api/checkin', { pnr, count: +$('ciCount').value });
    await loadCheckin();
  } catch (err) {
    alert(err.message);
  }
}

function tagCards(bags) {
  if (!bags.length) return '<p class="muted">No bags registered yet.</p>';
  return `
    <div class="tags">
      ${bags.map(b => `
        <div class="tag-card">
          <svg class="barcode" data-value="${esc(b.tag)}"></svg>
          <div>${esc(meta.labels[b.status])} · ${esc(b.location)}</div>
        </div>`).join('')}
    </div>
    <button class="btn ghost" onclick="window.print()">Reprint tags</button>`;
}

// ---------- Baggage scanning ----------
function viewScan() {
  // Step 1: lock the checkpoint for this session
  if (!lock) {
    show(`
      <div class="card">
        <h2>Start a scanning session · ${esc(user.airport)}</h2>
        <p class="muted">Choose the checkpoint you are working at. It stays locked until you end the session.</p>
        <div class="row">
          <select id="locSel">
            ${meta.locations.map(l => `<option value="${l.key}">${esc(l.label)}</option>`).join('')}
          </select>
          <button id="startBtn">Start session</button>
        </div>
      </div>`);
    $('startBtn').onclick = () => { lock = { location: $('locSel').value }; viewScan(); };
    return;
  }

  // Step 2: scan bags at the locked checkpoint
  const label = meta.locations.find(l => l.key === lock.location).label;
  show(`
    <div class="card">
      <div class="row between">
        <div>Locked at <b>${esc(label)}</b> · ${esc(user.airport)}</div>
        <button id="endBtn" class="btn ghost">End session</button>
      </div>
      <div class="tabs">
        <button id="modeSingle">Single scan</button>
        <button id="modeBulk">Bulk scan</button>
      </div>
      <div id="scanBox"></div>
      <div id="scanResults"></div>
    </div>`);

  $('endBtn').onclick = () => { lock = null; viewScan(); };
  $('modeSingle').onclick = () => drawScanMode('single');
  $('modeBulk').onclick = () => drawScanMode('bulk');
  drawScanMode('single');
}

function drawScanMode(mode) {
  $('modeSingle').classList.toggle('active', mode === 'single');
  $('modeBulk').classList.toggle('active', mode === 'bulk');
  $('scanBox').innerHTML = mode === 'single'
    ? `<div class="row">
         <input id="tagIn" placeholder="Scan or type a bag tag, e.g. SKY000001" autofocus>
         <button id="go">Process</button>
       </div>`
    : `<textarea id="tagIn" rows="6" placeholder="One tag per line"></textarea>
       <div class="row"><button id="go">Process all</button></div>`;

  $('go').onclick = () => submitScan(mode === 'single'
    ? [$('tagIn').value]
    : $('tagIn').value.split('\n'));

  // Handheld barcode scanners usually send Enter after each scan
  $('tagIn').onkeydown = (e) => {
    if (mode === 'single' && e.key === 'Enter') { e.preventDefault(); $('go').click(); }
  };
}

async function submitScan(tags) {
  const clean = tags.map(t => t.trim()).filter(Boolean);
  if (!clean.length) return;
  try {
    const { results } = await API.post('/api/scan', { tags: clean, location: lock.location });
    const html = results.map(r => `
      <div class="result ${r.ok ? 'ok' : 'bad'}"><b>${esc(r.tag)}</b> — ${esc(r.message)}</div>`).join('');
    $('scanResults').innerHTML = html + $('scanResults').innerHTML; // newest first
    $('tagIn').value = '';
    $('tagIn').focus();
  } catch (err) {
    $('scanResults').innerHTML = `<div class="alert">${esc(err.message)}</div>`;
  }
}

// ---------- Admin: dashboard ----------
async function viewDashboard() {
  const s = await API.get('/api/admin/stats');
  const cards = [
    ['Total passengers', s.totalPnrs],
    ['Checked in', s.checkedIn],
    ['Pending check-in', s.pending],
    ['Bags registered', s.totalBags],
    ['Bags collected', s.collected],
  ];
  show(`
    <div class="row between"><h2>Dashboard</h2><button id="refresh" class="btn ghost">Refresh</button></div>
    <div class="stats">
      ${cards.map(([label, value]) => `
        <div class="stat"><div class="num">${value}</div><div class="muted">${label}</div></div>`).join('')}
    </div>`);
  $('refresh').onclick = viewDashboard;
}

// ---------- Admin: PNR records ----------
async function viewPnrs() {
  show(`
    <div class="card">
      <h2>${editingItem ? 'Edit ' + esc(editingItem.pnr) : 'Add PNR record'}</h2>
      <form id="pnrForm" class="grid">
        <input id="fPnr" placeholder="PNR, e.g. SKYIND006" value="${esc(editingItem ? editingItem.pnr : '')}">
        <input id="fName" placeholder="Passenger name" value="${esc(editingItem ? editingItem.name : '')}">
        <input id="fFlight" placeholder="Flight, e.g. 6E-101" value="${esc(editingItem ? editingItem.flight : '')}">
        <input id="fRoute" placeholder="Route, e.g. MAA,BLR,DEL" value="${esc(editingItem ? editingItem.route.join(',') : '')}">
        <button>${editingItem ? 'Save changes' : 'Add PNR'}</button>
        ${editingItem ? '<button type="button" id="cancelEdit" class="btn ghost">Cancel</button>' : ''}
      </form>
      <div id="pnrMsg"></div>
    </div>
    <div class="card">
      <div class="row between">
        <input id="pnrSearch" placeholder="Search by PNR or name" value="${esc(pnrQuery)}">
        <select id="pnrLimit" style="flex:0">
          ${[5, 10, 20].map(n => `<option ${n === pnrLimit ? 'selected' : ''}>${n}</option>`).join('')}
        </select>
      </div>
      <div id="pnrTable"></div>
    </div>`);

  $('pnrForm').onsubmit = savePnrForm;
  if ($('cancelEdit')) $('cancelEdit').onclick = () => { editingItem = null; viewPnrs(); };
  $('pnrSearch').oninput = (e) => { pnrQuery = e.target.value; pnrPage = 1; loadPnrTable(); };
  $('pnrLimit').onchange = (e) => { pnrLimit = +e.target.value; pnrPage = 1; loadPnrTable(); };
  $('pnrTable').onclick = onPnrTableClick;
  loadPnrTable();
}

async function loadPnrTable() {
  const d = await API.get(`/api/admin/pnrs?q=${encodeURIComponent(pnrQuery)}&page=${pnrPage}&limit=${pnrLimit}`);
  pnrItems = d.items;
  $('pnrTable').innerHTML = `
    <table>
      <thead>
        <tr><th>PNR</th><th>Name</th><th>Flight</th><th>Route</th><th>Check-in</th><th></th></tr>
      </thead>
      <tbody>
        ${d.items.length ? d.items.map((p, i) => `
          <tr>
            <td>${esc(p.pnr)}</td>
            <td>${esc(p.name)}</td>
            <td>${esc(p.flight)}</td>
            <td>${esc(p.route.join(' → '))}</td>
            <td>${esc(p.checkinStatus.replace(/_/g, ' '))}</td>
            <td>
              <button class="btn small" data-edit="${i}">Edit</button>
              <button class="btn small danger" data-del="${esc(p.pnr)}">Delete</button>
            </td>
          </tr>`).join('') : '<tr><td colspan="6">No records found</td></tr>'}
      </tbody>
    </table>
    <div class="row between">
      <button class="btn ghost" data-go="${d.page - 1}" ${d.page <= 1 ? 'disabled' : ''}>← Prev</button>
      <span class="muted">Page ${d.page} of ${d.pages} · ${d.total} records</span>
      <button class="btn ghost" data-go="${d.page + 1}" ${d.page >= d.pages ? 'disabled' : ''}>Next →</button>
    </div>`;
}

async function onPnrTableClick(e) {
  const t = e.target;
  if (t.dataset.edit !== undefined) {
    editingItem = pnrItems[t.dataset.edit];
    viewPnrs();
  }
  if (t.dataset.del !== undefined) {
    if (!confirm(`Delete ${t.dataset.del} and its bags?`)) return;
    try {
      await API.del('/api/admin/pnrs/' + encodeURIComponent(t.dataset.del));
      loadPnrTable();
    } catch (err) {
      alert(err.message);
    }
  }
  if (t.dataset.go !== undefined) {
    pnrPage = +t.dataset.go;
    loadPnrTable();
  }
}

async function savePnrForm(e) {
  e.preventDefault();
  const body = {
    pnr: $('fPnr').value,
    name: $('fName').value,
    flight: $('fFlight').value,
    route: $('fRoute').value,
  };
  try {
    if (editingItem) await API.put('/api/admin/pnrs/' + encodeURIComponent(editingItem.pnr), body);
    else await API.post('/api/admin/pnrs', body);
    editingItem = null;
    viewPnrs();
  } catch (err) {
    $('pnrMsg').innerHTML = `<div class="alert">${esc(err.message)}</div>`;
  }
}

// ---------- Admin: staff accounts ----------
async function viewStaff() {
  const list = await API.get('/api/admin/staff');
  const airportOptions = Object.entries(meta.airports)
    .map(([code, name]) => `<option value="${code}">${code} – ${esc(name)}</option>`).join('');

  show(`
    <div class="card">
      <h2>Add staff account</h2>
      <form id="staffForm" class="grid">
        <input id="sName" placeholder="Full name">
        <input id="sEmail" type="email" placeholder="Email">
        <input id="sPass" placeholder="Temporary password (min 6)">
        <input id="sMobile" placeholder="Mobile number">
        <select id="sRole">
          <option value="checkin_staff">Check-in staff</option>
          <option value="baggage_staff">Baggage staff</option>
          <option value="admin">Admin</option>
        </select>
        <select id="sAirport">${airportOptions}</select>
        <button>Create staff</button>
      </form>
      <div id="staffMsg"></div>
    </div>
    <div class="card">
      <table>
        <thead>
          <tr><th>Name</th><th>Email</th><th>Role</th><th>Airport</th><th>Mobile</th><th></th></tr>
        </thead>
        <tbody>
          ${list.map(s => `
            <tr>
              <td>${esc(s.name)}</td>
              <td>${esc(s.email)}</td>
              <td>${esc(s.role)}</td>
              <td>${esc(s.airport || '—')}</td>
              <td>${esc(s.mobile || '—')}</td>
              <td>
                <button class="btn small ghost" data-reset="${esc(s.id)}">Reset password</button>
                <button class="btn small danger" data-remove="${esc(s.id)}">Delete</button>
              </td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>`);

  $('staffForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await API.post('/api/admin/staff', {
        name: $('sName').value,
        email: $('sEmail').value,
        password: $('sPass').value,
        mobile: $('sMobile').value,
        role: $('sRole').value,
        airport: $('sAirport').value,
      });
      viewStaff();
    } catch (err) {
      $('staffMsg').innerHTML = `<div class="alert">${esc(err.message)}</div>`;
    }
  };

  $('view').onclick = onStaffTableClick;
}

async function onStaffTableClick(e) {
  const t = e.target;
  try {
    if (t.dataset.reset) {
      const pw = prompt('New password (min 6 characters):');
      if (pw) {
        await API.post(`/api/admin/staff/${t.dataset.reset}/password`, { password: pw });
        alert('Password updated');
      }
    }
    if (t.dataset.remove && confirm('Delete this staff account?')) {
      await API.del('/api/admin/staff/' + t.dataset.remove);
      viewStaff();
    }
  } catch (err) {
    alert(err.message);
  }
}

// ---------- Admin: staff login logs ----------
async function viewLogs() {
  const logs = await API.get('/api/admin/logs');
  show(`
    <div class="card">
      <h2>Staff login activity</h2>
      <table>
        <thead>
          <tr><th>Name</th><th>Email</th><th>Role</th><th>Airport</th><th>Login</th><th>Logout</th><th>Session</th></tr>
        </thead>
        <tbody>
          ${logs.length ? logs.map(l => `
            <tr>
              <td>${esc(l.name)}</td>
              <td>${esc(l.email)}</td>
              <td>${esc(l.role)}</td>
              <td>${esc(l.airport || '—')}</td>
              <td>${fmt(l.loginTime)}</td>
              <td>${fmt(l.logoutTime)}</td>
              <td>${esc(l.sessionStatus)}</td>
            </tr>`).join('') : '<tr><td colspan="7">No activity yet</td></tr>'}
        </tbody>
      </table>
    </div>`);
}

boot();
