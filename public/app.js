'use strict';

/* ================= Helpers ================= */

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');
let META = { trip_statuses: [], booking_types: [], booking_statuses: [] };

async function api(method, path, body) {
  const res = await fetch('/api' + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.details = data && data.details;
    err.status = res.status;
    throw err;
  }
  return data;
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => (n < 0 ? '-' : '') + '$' + Math.abs(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const moneyShort = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('en-US');
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const badge = (s, label) => `<span class="badge ${esc(s)}">${esc(label || cap(s))}</span>`;

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso + 'T00:00:00Z');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
function dateRange(a, b) {
  if (!a) return '—';
  if (!b || a === b) return fmtDate(a);
  return `${fmtDate(a)} – ${fmtDate(b)}`;
}
function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function daysBetween(a, b) {
  return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
}
function relDays(iso) {
  const n = daysBetween(localToday(), iso);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}
function paymentState(p) {
  if (p.paid_date) return badge('paid', 'Paid ' + fmtDate(p.paid_date));
  if (p.due_date < localToday()) return badge('overdue', 'Overdue');
  return badge('pending', 'Due ' + relDays(p.due_date));
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
}

function showError(e) {
  view.innerHTML = `<div class="panel"><h2>Something went wrong</h2><p>${esc(e.message)}</p><a class="btn" href="#/dashboard">Back to dashboard</a></div>`;
}

/* ================= Modal forms ================= */

/**
 * fields: [{ name, label, type: text|email|tel|number|date|select|textarea, options?, required?, full?, step? }]
 * onSubmit(values) may throw an api error; field-level details are shown inline.
 */
function openForm({ title, fields, values = {}, submitLabel = 'Save', onSubmit }) {
  const dlg = $('#modal');
  $('#modal-title').textContent = title;
  $('#modal-submit').textContent = submitLabel;
  $('#modal-error').hidden = true;
  $('#modal-body').innerHTML = `<div class="fields">${fields.map((f) => {
    const v = values[f.name] ?? f.default ?? '';
    const req = f.required ? ' required' : '';
    let input;
    if (f.type === 'select') {
      input = `<select name="${f.name}"${req}>${f.options.map((o) => {
        const [val, label] = Array.isArray(o) ? o : [o, cap(o)];
        return `<option value="${esc(val)}"${String(val) === String(v) ? ' selected' : ''}>${esc(label)}</option>`;
      }).join('')}</select>`;
    } else if (f.type === 'textarea') {
      input = `<textarea name="${f.name}" rows="3">${esc(v)}</textarea>`;
    } else {
      const extra = f.type === 'number' ? ` step="${f.step || 'any'}" min="0"` : '';
      input = `<input name="${f.name}" type="${f.type || 'text'}" value="${esc(v)}"${req}${extra}>`;
    }
    return `<label class="field${f.full ? ' full' : ''}" data-field="${f.name}">${esc(f.label)}${f.required ? ' *' : ''}${input}<span class="err"></span></label>`;
  }).join('')}</div>`;

  const form = $('#modal-form');
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    form.querySelectorAll('.field').forEach((el) => { el.classList.remove('invalid'); $('.err', el).textContent = ''; });
    $('#modal-error').hidden = true;
    const data = {};
    for (const f of fields) {
      const raw = form.elements[f.name].value;
      data[f.name] = f.type === 'number' && raw !== '' ? Number(raw) : raw;
    }
    const btn = $('#modal-submit');
    btn.disabled = true;
    try {
      await onSubmit(data);
      dlg.close();
    } catch (e) {
      if (e.details) {
        for (const [k, msg] of Object.entries(e.details)) {
          const el = form.querySelector(`[data-field="${k}"]`);
          if (el) { el.classList.add('invalid'); $('.err', el).textContent = msg; }
        }
      }
      const err = $('#modal-error');
      err.textContent = e.details ? 'Please fix the highlighted fields.' : e.message;
      err.hidden = false;
    } finally {
      btn.disabled = false;
    }
  };
  $('#modal-cancel').onclick = () => dlg.close();
  dlg.showModal();
  const first = form.querySelector('input, select, textarea');
  if (first) first.focus();
}

async function confirmDelete(what, fn) {
  if (!window.confirm(`Delete ${what}? This cannot be undone.`)) return;
  try { await fn(); toast('Deleted'); render(); } catch (e) { alert(e.message); }
}

/* ================= Field definitions ================= */

const clientFields = () => [
  { name: 'first_name', label: 'First name', required: true },
  { name: 'last_name', label: 'Last name', required: true },
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'phone', label: 'Phone', type: 'tel' },
  { name: 'notes', label: 'Notes (preferences, loyalty numbers, special dates)', type: 'textarea', full: true },
];

const tripFields = (clients) => [
  { name: 'title', label: 'Trip name', required: true, full: true },
  { name: 'client_id', label: 'Client', type: 'select', required: true, full: true,
    options: clients.map((c) => [c.id, `${c.last_name}, ${c.first_name}`]) },
  { name: 'origin', label: 'Departing from (city or airport)' },
  { name: 'destination', label: 'Destination', required: true },
  { name: 'travelers', label: 'Travelers', type: 'number', step: 1, default: 1 },
  { name: 'start_date', label: 'Departs', type: 'date', required: true },
  { name: 'end_date', label: 'Returns', type: 'date', required: true },
  { name: 'status', label: 'Status', type: 'select', options: META.trip_statuses, default: 'inquiry' },
  { name: 'notes', label: 'Notes', type: 'textarea', full: true },
];

const bookingFields = () => [
  { name: 'type', label: 'Type', type: 'select', options: META.booking_types, required: true },
  { name: 'status', label: 'Status', type: 'select', options: META.booking_statuses, default: 'pending' },
  { name: 'supplier', label: 'Supplier', required: true },
  { name: 'confirmation_no', label: 'Confirmation #' },
  { name: 'description', label: 'Description', full: true },
  { name: 'start_date', label: 'From', type: 'date' },
  { name: 'end_date', label: 'To', type: 'date' },
  { name: 'cost', label: 'Net cost (paid to supplier)', type: 'number', step: '0.01' },
  { name: 'price', label: 'Client price', type: 'number', step: '0.01' },
];

const paymentFields = () => [
  { name: 'label', label: 'Label', required: true, default: 'Deposit' },
  { name: 'amount', label: 'Amount', type: 'number', step: '0.01', required: true },
  { name: 'due_date', label: 'Due date', type: 'date', required: true },
  { name: 'paid_date', label: 'Paid on (blank if unpaid)', type: 'date' },
  { name: 'method', label: 'Method', full: true },
];

async function newTrip(presetClientId) {
  const clients = await api('GET', '/clients');
  if (!clients.length) { toast('Add a client first'); return; }
  openForm({
    title: 'New trip', fields: tripFields(clients), values: { client_id: presetClientId || clients[0].id },
    submitLabel: 'Create trip',
    onSubmit: async (v) => { const t = await api('POST', '/trips', v); location.hash = `#/trips/${t.id}`; toast('Trip created'); },
  });
}

function newClient() {
  openForm({
    title: 'New client', fields: clientFields(), submitLabel: 'Add client',
    onSubmit: async (v) => { const c = await api('POST', '/clients', v); location.hash = `#/clients/${c.id}`; toast('Client added'); },
  });
}

/* ================= Views ================= */

function tripRow(t, { showClient = true } = {}) {
  return `<tr class="clickable" data-href="#/trips/${t.id}">
    <td><strong>${esc(t.title)}</strong><div class="small">${esc(t.destination)}</div></td>
    ${showClient ? `<td>${esc(t.client_name)}</td>` : ''}
    <td>${dateRange(t.start_date, t.end_date)}<div class="small">${t.travelers} traveler${t.travelers === 1 ? '' : 's'}</div></td>
    <td>${badge(t.status)}</td>
    <td class="num">${money(t.total_price)}</td>
    <td class="num ${t.balance > 0 && t.status !== 'cancelled' ? 'money-neg' : ''}">${money(t.balance)}</td>
  </tr>`;
}
const tripTableHead = (showClient = true) => `<tr><th>Trip</th>${showClient ? '<th>Client</th>' : ''}<th>Dates</th><th>Status</th><th class="num">Price</th><th class="num">Balance</th></tr>`;

async function renderDashboard() {
  const d = await api('GET', `/dashboard?today=${localToday()}`);
  const p = d.pipeline;
  const owed = d.overdue_payments.reduce((s, x) => s + x.amount, 0);
  const paymentsTable = (rows, emptyMsg) => rows.length ? `<table>
      <tr><th>Client / trip</th><th>Payment</th><th>Due</th><th class="num">Amount</th></tr>
      ${rows.map((x) => `<tr class="clickable" data-href="#/trips/${x.trip_id}">
        <td>${esc(x.client_name)}<div class="small">${esc(x.trip_title)}</div></td>
        <td>${esc(x.label)}</td><td>${fmtDate(x.due_date)}<div class="small">${relDays(x.due_date)}</div></td>
        <td class="num">${money(x.amount)}</td></tr>`).join('')}
    </table>` : `<div class="empty">${emptyMsg}</div>`;

  view.innerHTML = `
    <div class="page-head">
      <div><h1>Dashboard</h1><div class="sub">${fmtDate(d.today)}</div></div>
      <div class="actions"><button class="btn" id="new-client">New client</button><button class="btn primary" id="new-trip">New trip</button></div>
    </div>
    <div class="stats">
      <div class="stat"><div class="label">Open inquiries</div><div class="value">${p.inquiry}</div></div>
      <div class="stat"><div class="label">Quotes out</div><div class="value">${p.quoted}</div></div>
      <div class="stat"><div class="label">Booked trips</div><div class="value">${p.booked}</div></div>
      <div class="stat"><div class="label">${d.year.year} sales</div><div class="value">${moneyShort(d.year.revenue)}</div></div>
      <div class="stat"><div class="label">${d.year.year} gross margin</div><div class="value">${moneyShort(d.year.margin)}</div></div>
      <div class="stat ${owed > 0 ? 'alert' : ''}"><div class="label">Overdue from clients</div><div class="value">${moneyShort(owed)}</div></div>
    </div>
    <div class="grid two">
      <section class="panel"><h2>Departing in the next 30 days</h2>
        ${d.upcoming.length ? `<table>${d.upcoming.map((t) => `<tr class="clickable" data-href="#/trips/${t.id}">
          <td><strong>${esc(t.title)}</strong><div class="small">${esc(t.client_name)} · ${esc(t.destination)}</div></td>
          <td>${fmtDate(t.start_date)}<div class="small">${relDays(t.start_date)}</div></td><td>${badge(t.status)}</td></tr>`).join('')}</table>`
          : '<div class="empty">No departures in the next 30 days.</div>'}
      </section>
      <section class="panel"><h2>Clients traveling now</h2>
        ${d.traveling.length ? `<table>${d.traveling.map((t) => `<tr class="clickable" data-href="#/trips/${t.id}">
          <td><strong>${esc(t.client_name)}</strong><div class="small">${esc(t.title)} · ${esc(t.destination)}</div></td>
          <td>Returns ${fmtDate(t.end_date)}</td></tr>`).join('')}</table>`
          : '<div class="empty">Nobody is traveling right now.</div>'}
      </section>
      <section class="panel"><h2>Overdue payments</h2>${paymentsTable(d.overdue_payments, 'Nothing overdue.')}</section>
      <section class="panel"><h2>Payments due in the next 14 days</h2>${paymentsTable(d.due_soon_payments, 'Nothing due in the next two weeks.')}</section>
      <section class="panel"><h2>Bookings awaiting supplier confirmation</h2>
        ${d.unconfirmed_bookings.length ? `<table>
          <tr><th>Booking</th><th>Trip</th><th>Departs</th></tr>
          ${d.unconfirmed_bookings.map((b) => `<tr class="clickable" data-href="#/trips/${b.trip_id}">
            <td>${esc(cap(b.type))} · ${esc(b.supplier)}<div class="small">${esc(b.description || '')}</div></td>
            <td>${esc(b.trip_title)}</td><td>${fmtDate(b.trip_start)}</td></tr>`).join('')}</table>`
          : '<div class="empty">All bookings on booked trips are confirmed.</div>'}
      </section>
    </div>`;
  $('#new-trip').onclick = () => newTrip();
  $('#new-client').onclick = newClient;
}

const tripFilters = { status: 'inquiry,quoted,booked', q: '' };

async function renderTrips() {
  const params = new URLSearchParams();
  if (tripFilters.status) params.set('status', tripFilters.status);
  if (tripFilters.q) params.set('q', tripFilters.q);
  const trips = await api('GET', `/trips?${params}`);
  const chip = (val, label) => `<button class="chip ${tripFilters.status === val ? 'on' : ''}" data-status="${val}">${label}</button>`;

  view.innerHTML = `
    <div class="page-head"><h1>Trips</h1><button class="btn primary" id="new-trip">New trip</button></div>
    <div class="toolbar">
      <input type="search" id="trip-q" placeholder="Search trip, destination or client" value="${esc(tripFilters.q)}">
      <div class="chips">
        ${chip('inquiry,quoted,booked', 'Active')}${chip('inquiry', 'Inquiries')}${chip('quoted', 'Quoted')}
        ${chip('booked', 'Booked')}${chip('completed', 'Completed')}${chip('cancelled', 'Cancelled')}${chip('', 'All')}
      </div>
    </div>
    <div class="panel">${trips.length ? `<table>${tripTableHead()}${trips.map((t) => tripRow(t)).join('')}</table>`
      : '<div class="empty">No trips match.</div>'}</div>`;

  $('#new-trip').onclick = () => newTrip();
  view.querySelectorAll('.chip').forEach((b) => { b.onclick = () => { tripFilters.status = b.dataset.status; renderTrips(); }; });
  const q = $('#trip-q');
  q.oninput = () => {
    clearTimeout(renderTrips.t);
    renderTrips.t = setTimeout(async () => { tripFilters.q = q.value; await renderTrips(); const el = $('#trip-q'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }, 250);
  };
}

async function renderTrip(id) {
  const t = await api('GET', `/trips/${id}`);
  const nights = daysBetween(t.start_date, t.end_date);
  const scheduled = t.payments.reduce((s, p) => s + p.amount, 0);
  const unscheduled = Math.round((t.total_price - scheduled) * 100) / 100;

  view.innerHTML = `
    <a class="crumb" href="#/trips">← Trips</a>
    <div class="page-head">
      <div><h1>${esc(t.title)} ${badge(t.status)}</h1>
        <div class="sub">${t.origin ? `${esc(t.origin)} → ` : ''}${esc(t.destination)} · ${dateRange(t.start_date, t.end_date)} · ${nights} night${nights === 1 ? '' : 's'}</div></div>
      <div class="actions">
        <select id="status-select" aria-label="Change status" style="width:auto">
          ${META.trip_statuses.map((s) => `<option value="${s}"${s === t.status ? ' selected' : ''}>${cap(s)}</option>`).join('')}
        </select>
        <a class="btn" href="#/flights?trip=${t.id}">Find flights</a>
        <button class="btn" id="edit-trip">Edit</button>
        <button class="btn danger" id="delete-trip">Delete</button>
      </div>
    </div>
    <div class="stats">
      <div class="stat"><div class="label">Client price</div><div class="value">${money(t.total_price)}</div></div>
      <div class="stat"><div class="label">Net cost</div><div class="value">${money(t.total_cost)}</div></div>
      <div class="stat"><div class="label">Gross margin</div><div class="value">${money(t.margin)}</div></div>
      <div class="stat"><div class="label">Received</div><div class="value">${money(t.paid)}</div></div>
      <div class="stat ${t.balance > 0 && t.status !== 'cancelled' ? 'alert' : ''}"><div class="label">Balance due</div><div class="value">${money(t.balance)}</div></div>
    </div>
    <section class="panel">
      <dl class="facts">
        <div><dt>Client</dt><dd><a href="#/clients/${t.client.id}">${esc(t.client.first_name)} ${esc(t.client.last_name)}</a></dd></div>
        <div><dt>Email</dt><dd>${t.client.email ? `<a href="mailto:${esc(t.client.email)}">${esc(t.client.email)}</a>` : '—'}</dd></div>
        <div><dt>Phone</dt><dd>${esc(t.client.phone || '—')}</dd></div>
        <div><dt>Travelers</dt><dd>${t.travelers}</dd></div>
      </dl>
      ${t.notes ? `<p class="notes">${esc(t.notes)}</p>` : ''}
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Bookings &amp; itinerary</h2><button class="btn sm primary" id="add-booking">Add booking</button></div>
      ${t.bookings.length ? `<table>
        <tr><th>Item</th><th>Dates</th><th>Confirmation</th><th>Status</th><th class="num">Cost</th><th class="num">Price</th><th></th></tr>
        ${t.bookings.map((b) => `<tr>
          <td><strong>${esc(cap(b.type))}</strong> · ${esc(b.supplier)}<div class="small">${esc(b.description || '')}</div></td>
          <td>${dateRange(b.start_date, b.end_date)}</td>
          <td>${esc(b.confirmation_no || '—')}</td>
          <td>${badge(b.status)}</td>
          <td class="num">${money(b.cost)}</td><td class="num">${money(b.price)}</td>
          <td class="row-actions"><button class="btn link" data-edit-booking="${b.id}">Edit</button><button class="btn link danger" data-del-booking="${b.id}">Delete</button></td>
        </tr>`).join('')}</table>`
        : '<div class="empty">No bookings yet. Add flights, hotels, tours and other components here.</div>'}
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Payment schedule</h2><button class="btn sm primary" id="add-payment">Add payment</button></div>
      ${t.payments.length ? `<table>
        <tr><th>Payment</th><th>Due</th><th>Status</th><th>Method</th><th class="num">Amount</th><th></th></tr>
        ${t.payments.map((p) => `<tr>
          <td>${esc(p.label)}</td><td>${fmtDate(p.due_date)}</td><td>${paymentState(p)}</td><td>${esc(p.method || '—')}</td>
          <td class="num">${money(p.amount)}</td>
          <td class="row-actions">${p.paid_date ? '' : `<button class="btn link" data-paid="${p.id}">Mark paid</button>`}<button class="btn link" data-edit-payment="${p.id}">Edit</button><button class="btn link danger" data-del-payment="${p.id}">Delete</button></td>
        </tr>`).join('')}</table>`
        : '<div class="empty">No payments scheduled.</div>'}
      ${t.total_price > 0 && Math.abs(unscheduled) >= 0.01 ? `<p class="small" style="color:var(--warn);margin:12px 0 0">
        ${unscheduled > 0 ? `${money(unscheduled)} of the trip price has no payment scheduled yet.` : `Scheduled payments exceed the trip price by ${money(-unscheduled)}.`}</p>` : ''}
    </section>`;

  const reload = () => renderTrip(id);
  $('#status-select').onchange = async (e) => {
    try { await api('PATCH', `/trips/${id}`, { status: e.target.value }); toast('Status updated'); reload(); } catch (err) { alert(err.message); }
  };
  $('#edit-trip').onclick = async () => {
    const clients = await api('GET', '/clients');
    openForm({ title: 'Edit trip', fields: tripFields(clients), values: t,
      onSubmit: async (v) => { await api('PATCH', `/trips/${id}`, v); toast('Trip saved'); reload(); } });
  };
  $('#delete-trip').onclick = () => {
    if (!confirm(`Delete "${t.title}" with its bookings and payments? This cannot be undone.`)) return;
    api('DELETE', `/trips/${id}`).then(() => { toast('Trip deleted'); location.hash = '#/trips'; }).catch((e) => alert(e.message));
  };
  $('#add-booking').onclick = () => openForm({ title: 'Add booking', fields: bookingFields(),
    values: { start_date: t.start_date, end_date: t.end_date },
    onSubmit: async (v) => { await api('POST', `/trips/${id}/bookings`, v); toast('Booking added'); reload(); } });
  $('#add-payment').onclick = () => openForm({ title: 'Add payment', fields: paymentFields(),
    values: { amount: t.payments.length ? (unscheduled > 0 ? unscheduled : '') : '', label: t.payments.length ? 'Final balance' : 'Deposit' },
    onSubmit: async (v) => { await api('POST', `/trips/${id}/payments`, v); toast('Payment added'); reload(); } });

  view.querySelectorAll('[data-edit-booking]').forEach((b) => { b.onclick = () => {
    const bk = t.bookings.find((x) => x.id === Number(b.dataset.editBooking));
    openForm({ title: 'Edit booking', fields: bookingFields(), values: bk,
      onSubmit: async (v) => { await api('PATCH', `/bookings/${bk.id}`, v); toast('Booking saved'); reload(); } });
  }; });
  view.querySelectorAll('[data-del-booking]').forEach((b) => { b.onclick = () => confirmDelete('this booking', () => api('DELETE', `/bookings/${b.dataset.delBooking}`)); });
  view.querySelectorAll('[data-edit-payment]').forEach((b) => { b.onclick = () => {
    const p = t.payments.find((x) => x.id === Number(b.dataset.editPayment));
    openForm({ title: 'Edit payment', fields: paymentFields(), values: p,
      onSubmit: async (v) => { await api('PATCH', `/payments/${p.id}`, v); toast('Payment saved'); reload(); } });
  }; });
  view.querySelectorAll('[data-del-payment]').forEach((b) => { b.onclick = () => confirmDelete('this payment', () => api('DELETE', `/payments/${b.dataset.delPayment}`)); });
  view.querySelectorAll('[data-paid]').forEach((b) => { b.onclick = () => {
    const p = t.payments.find((x) => x.id === Number(b.dataset.paid));
    openForm({ title: `Record payment: ${p.label}`, submitLabel: 'Mark paid',
      fields: [{ name: 'paid_date', label: 'Paid on', type: 'date', required: true }, { name: 'method', label: 'Method' }],
      values: { paid_date: localToday(), method: p.method || 'Credit card' },
      onSubmit: async (v) => { await api('PATCH', `/payments/${p.id}`, v); toast('Payment recorded'); reload(); } });
  }; });
}

let clientQuery = '';
async function renderClients() {
  const clients = await api('GET', `/clients?q=${encodeURIComponent(clientQuery)}`);
  view.innerHTML = `
    <div class="page-head"><h1>Clients</h1><button class="btn primary" id="new-client">New client</button></div>
    <div class="toolbar"><input type="search" id="client-q" placeholder="Search name, email or phone" value="${esc(clientQuery)}"></div>
    <div class="panel">${clients.length ? `<table>
      <tr><th>Name</th><th>Email</th><th>Phone</th><th class="num">Trips</th><th>Latest trip</th></tr>
      ${clients.map((c) => `<tr class="clickable" data-href="#/clients/${c.id}">
        <td><strong>${esc(c.last_name)}, ${esc(c.first_name)}</strong></td><td>${esc(c.email || '—')}</td><td>${esc(c.phone || '—')}</td>
        <td class="num">${c.trip_count}</td><td>${fmtDate(c.last_trip)}</td></tr>`).join('')}</table>`
      : '<div class="empty">No clients match.</div>'}</div>`;
  $('#new-client').onclick = newClient;
  const q = $('#client-q');
  q.oninput = () => {
    clearTimeout(renderClients.t);
    renderClients.t = setTimeout(async () => { clientQuery = q.value; await renderClients(); const el = $('#client-q'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }, 250);
  };
}

async function renderClient(id) {
  const c = await api('GET', `/clients/${id}`);
  const lifetime = c.trips.filter((t) => ['booked', 'completed'].includes(t.status)).reduce((s, t) => s + t.total_price, 0);
  view.innerHTML = `
    <a class="crumb" href="#/clients">← Clients</a>
    <div class="page-head">
      <div><h1>${esc(c.first_name)} ${esc(c.last_name)}</h1><div class="sub">Client since ${fmtDate(c.created_at.slice(0, 10))}</div></div>
      <div class="actions"><button class="btn" id="edit-client">Edit</button><button class="btn danger" id="delete-client">Delete</button>
        <button class="btn primary" id="new-trip">New trip</button></div>
    </div>
    <section class="panel">
      <dl class="facts">
        <div><dt>Email</dt><dd>${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '—'}</dd></div>
        <div><dt>Phone</dt><dd>${esc(c.phone || '—')}</dd></div>
        <div><dt>Trips</dt><dd>${c.trips.length}</dd></div>
        <div><dt>Lifetime bookings</dt><dd>${money(lifetime)}</dd></div>
      </dl>
      ${c.notes ? `<p class="notes">${esc(c.notes)}</p>` : ''}
    </section>
    <section class="panel"><h2>Trips</h2>
      ${c.trips.length ? `<table>${tripTableHead(false)}${c.trips.map((t) => tripRow(t, { showClient: false })).join('')}</table>`
        : '<div class="empty">No trips yet.</div>'}
    </section>`;
  $('#new-trip').onclick = () => newTrip(c.id);
  $('#edit-client').onclick = () => openForm({ title: 'Edit client', fields: clientFields(), values: c,
    onSubmit: async (v) => { await api('PATCH', `/clients/${id}`, v); toast('Client saved'); renderClient(id); } });
  $('#delete-client').onclick = () => {
    if (!confirm(`Delete ${c.first_name} ${c.last_name} and all ${c.trips.length} of their trips? This cannot be undone.`)) return;
    api('DELETE', `/clients/${id}`).then(() => { toast('Client deleted'); location.hash = '#/clients'; }).catch((e) => alert(e.message));
  };
}

/* ================= Flights (Google Flights hand-off) ================= */

// Google Flights has no public API, so this page builds pre-filled Google Flights
// searches from its natural-language `q` parameter and opens them in a new tab.
const CABINS = [['economy', 'Economy'], ['premium economy', 'Premium economy'], ['business', 'Business'], ['first', 'First']];

function googleFlightsUrl({ from, to, depart, ret, adults, cabin, nonstop, month }) {
  let q = `Flights to ${to} from ${from}`;
  if (month) q += ` in ${month}`;
  else if (depart) q += ` on ${depart}`;
  q += ret ? ` through ${ret}` : ' one way';
  if (adults > 1) q += ` for ${adults} adults`;
  if (cabin && cabin !== 'economy') q += ` ${cabin} class`;
  if (nonstop) q += ' nonstop';
  return `https://www.google.com/travel/flights?q=${encodeURIComponent(q)}&curr=USD&hl=en`;
}

function monthName(iso) {
  return new Date(iso + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

const flightForm = { from: localStorage.getItem('flights.from') || '', to: '', depart: '', ret: '', adults: 1, cabin: 'economy', nonstop: false, tripId: null };

async function renderFlights(tripId) {
  if (!tripId) flightForm.tripId = null;
  if (tripId) {
    const t = await api('GET', `/trips/${tripId}`);
    // A trip's destination can describe a whole route ("Rome & Amalfi Coast, Italy"); search the first place.
    const flyTo = t.destination.split(/\s+(?:&|and|\+)\s+|\s*\/\s*|\s+(?:to|then)\s+/i)[0].trim() || t.destination;
    Object.assign(flightForm, { from: t.origin || flightForm.from, to: flyTo, depart: t.start_date, ret: t.end_date, adults: t.travelers, tripId: t.id, tripTitle: t.title });
  }
  const trips = (await api('GET', '/trips?status=inquiry,quoted,booked')).filter((t) => t.flight_count === 0 && t.end_date >= localToday());
  const f = flightForm;

  view.innerHTML = `
    <div class="page-head"><div><h1>Find flights</h1>
      <div class="sub">Searches open in Google Flights, with its date grid, price graph and price tracking.</div></div></div>
    ${f.tripId ? `<p class="small">Filled in from <a href="#/trips/${f.tripId}">${esc(f.tripTitle)}</a>.</p>` : ''}
    <section class="panel">
      <form id="flight-form" class="fields" novalidate>
        <label class="field">From *<input name="from" value="${esc(f.from)}" placeholder="City or airport, e.g. New York or JFK" required></label>
        <label class="field">To *<input name="to" value="${esc(f.to)}" placeholder="City or airport you fly into" required></label>
        <label class="field">Depart<input name="depart" type="date" value="${esc(f.depart)}"></label>
        <label class="field">Return (blank for one way)<input name="ret" type="date" value="${esc(f.ret)}"></label>
        <label class="field">Adults<input name="adults" type="number" min="1" max="9" step="1" value="${f.adults}"></label>
        <label class="field">Cabin<select name="cabin">${CABINS.map(([v, l]) => `<option value="${v}"${v === f.cabin ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field full" style="flex-direction:row;align-items:center;gap:8px"><input name="nonstop" type="checkbox" style="width:auto"${f.nonstop ? ' checked' : ''}> Nonstop only</label>
        <p class="form-error full" id="flight-error" hidden></p>
        <div class="full actions"><button class="btn primary" type="submit">Search Google Flights ↗</button></div>
      </form>
    </section>
    <section class="panel" id="strategies"></section>
    <section class="panel"><h2>Upcoming trips with no flights booked</h2>
      ${trips.length ? `<table><tr><th>Trip</th><th>Dates</th><th>Status</th><th></th></tr>
        ${trips.map((t) => `<tr><td><strong>${esc(t.title)}</strong><div class="small">${esc(t.client_name)} · ${t.origin ? esc(t.origin) + ' → ' : ''}${esc(t.destination)}</div></td>
          <td>${dateRange(t.start_date, t.end_date)}</td><td>${badge(t.status)}</td>
          <td class="row-actions"><a class="btn sm" href="#/flights?trip=${t.id}">Use this trip</a></td></tr>`).join('')}</table>`
        : '<div class="empty">Every upcoming trip has a flight booked.</div>'}
    </section>`;

  const form = $('#flight-form');
  const read = () => ({
    from: form.elements.from.value.trim(), to: form.elements.to.value.trim(),
    depart: form.elements.depart.value, ret: form.elements.ret.value,
    adults: Math.max(1, Math.min(9, Number(form.elements.adults.value) || 1)),
    cabin: form.elements.cabin.value, nonstop: form.elements.nonstop.checked,
  });

  function drawStrategies() {
    const v = read();
    const box = $('#strategies');
    if (!v.from || !v.to) {
      box.innerHTML = '<h2>Ways to find a cheaper fare</h2><div class="empty">Enter where from and where to, and searches for each money-saving strategy appear here.</div>';
      return;
    }
    const link = (opts, label, hint) => `<li><a href="${esc(googleFlightsUrl({ ...v, ...opts }))}" target="_blank" rel="noopener">${esc(label)} ↗</a><div class="small">${hint}</div></li>`;
    const items = [];
    items.push(link({}, v.ret ? 'Round trip' : 'One way', 'The main search. Click the dates in Google Flights to open the date grid and price graph, and compare midweek with weekend departures.'));
    if (v.ret) {
      items.push(link({ ret: '' }, `One way out: ${v.from} → ${v.to}`, 'Add this to the one-way back below. If the two together beat the round trip, book two one-ways.'));
      items.push(link({ from: v.to, to: v.from, depart: v.ret, ret: '' }, `One way back: ${v.to} → ${v.from}`, 'Can be on a different airline from the way out.'));
    }
    if (!v.nonstop) items.push(link({ nonstop: true }, 'Nonstop only', 'Only take a one-stop fare if it saves $100 or more over the cheapest nonstop.'));
    if (v.depart) items.push(link({ month: monthName(v.depart), ret: '' }, `Cheapest days in ${monthName(v.depart)} (one way)`, 'For flexible dates: Google shows the lowest one-way fare for each day of the month.'));
    box.innerHTML = `<h2>Ways to find a cheaper fare</h2>
      <ul class="strategy-list">${items.join('')}</ul>
      <p class="small" style="margin:12px 0 0">Nearby airports: in Google Flights, click the destination and add airports within about 2 hours (for example Oakland or San Jose for San Francisco). Count the train or car cost both ways before deciding. Turn on <strong>Track prices</strong> there to get an email when the fare drops.</p>`;
  }
  drawStrategies();
  form.addEventListener('input', () => {
    Object.assign(flightForm, read());
    drawStrategies();
  });
  form.onsubmit = (e) => {
    e.preventDefault();
    const v = read();
    const err = $('#flight-error');
    if (!v.from || !v.to) { err.textContent = 'Enter where you are flying from and to.'; err.hidden = false; return; }
    if (v.depart && v.ret && v.ret < v.depart) { err.textContent = 'The return date is before the departure date.'; err.hidden = false; return; }
    err.hidden = true;
    localStorage.setItem('flights.from', v.from);
    window.open(googleFlightsUrl(v), '_blank', 'noopener');
  };
}

/* ================= Router ================= */

const routes = [
  [/^#\/dashboard$/, renderDashboard, 'dashboard'],
  [/^#\/flights(?:\?trip=(\d+))?$/, renderFlights, 'flights'],
  [/^#\/trips$/, renderTrips, 'trips'],
  [/^#\/trips\/(\d+)$/, renderTrip, 'trips'],
  [/^#\/clients$/, renderClients, 'clients'],
  [/^#\/clients\/(\d+)$/, renderClient, 'clients'],
];

async function render() {
  const hash = location.hash || '#/dashboard';
  const route = routes.find(([re]) => re.test(hash));
  if (!route) { location.hash = '#/dashboard'; return; }
  const [re, fn, nav] = route;
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === nav));
  try {
    await fn(...hash.match(re).slice(1).map(Number));
  } catch (e) {
    showError(e);
  }
}

// Row clicks navigate (event delegation, so re-rendered tables work too).
view.addEventListener('click', (e) => {
  if (e.target.closest('button, a, select, input')) return;
  const row = e.target.closest('[data-href]');
  if (row) location.hash = row.dataset.href;
});

window.addEventListener('hashchange', render);
api('GET', '/meta').then((m) => { META = m; render(); }).catch(showError);
