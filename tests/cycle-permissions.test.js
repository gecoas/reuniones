import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Pool } from 'pg';
import { chromium } from 'playwright';
import '../minute-pdf.js';

const baseUrl = process.env.TEST_BASE_URL || process.env.APP_URL || 'http://127.0.0.1:8089';
const secret = process.env.TEST_IMPERSONATION_SECRET;
const ids = {
  director: '00000000-0000-4000-8000-000000000001', responsible: '00000000-0000-4000-8000-000000000002',
  member: '00000000-0000-4000-8000-000000000003', outsider: '00000000-0000-4000-8000-000000000004',
  weekly: '00000000-0000-4000-8000-000000000011', monthly: '00000000-0000-4000-8000-000000000012',
  planned: '00000000-0000-4000-8000-000000000021', held: '00000000-0000-4000-8000-000000000022',
  sentMeeting: '00000000-0000-4000-8000-000000000023', incompleteMeeting: '00000000-0000-4000-8000-000000000024',
  draftMinute: '00000000-0000-4000-8000-000000000031',
  sentMinute: '00000000-0000-4000-8000-000000000032', incompleteMinute: '00000000-0000-4000-8000-000000000033',
  note: '00000000-0000-4000-8000-000000000041'
};
const emails = {
  director: 'prueba.direccion@alcaste-lasfuentes.com',
  responsible: 'prueba.responsable@alcaste-lasfuentes.com',
  member: 'prueba.miembro@alcaste-lasfuentes.com',
  outsider: 'prueba.ajeno@alcaste-lasfuentes.com'
};
const pool = process.env.TEST_DATABASE_URL ? new Pool({ connectionString: process.env.TEST_DATABASE_URL }) : null;
const sessions = {};

async function request(path, session, { method = 'GET', body } = {}) {
  const headers = {};
  if (session) headers.Cookie = `session=${session}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: response.status, data, text };
}

before(async () => {
  assert.ok(secret, 'TEST_IMPERSONATION_SECRET debe existir solo en el entorno de pruebas');
  for (const [role, email] of Object.entries(emails)) {
    const response = await fetch(`${baseUrl}/__test/impersonate`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Test-Impersonation-Secret': secret }, body: JSON.stringify({ email }) });
    const data = await response.json();
    assert.equal(response.status, 200, `suplantación de prueba fallida para ${role}`);
    assert.equal(data.email, email);
    sessions[role] = data.cookie;
  }
  const secondSession = await fetch(`${baseUrl}/__test/impersonate`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Test-Impersonation-Secret': secret }, body: JSON.stringify({ email: emails.responsible }) });
  sessions.responsibleSecond = (await secondSession.json()).cookie;
});

after(async () => { await pool?.end(); });

test('la suplantación requiere secreto y solo admite las cuatro identidades semilla', async () => {
  const denied = await request('/__test/impersonate', null, { method: 'POST', body: { email: emails.member } });
  assert.equal(denied.status, 403);
  const unknown = await fetch(`${baseUrl}/__test/impersonate`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Test-Impersonation-Secret': secret }, body: JSON.stringify({ email: 'otro@alcaste-lasfuentes.com' }) });
  assert.equal(unknown.status, 400);
  const audit = await pool.query('SELECT COUNT(*)::int AS count FROM test_impersonation_audit WHERE impersonated_user_id = ANY($1::uuid[])', [[ids.director, ids.responsible, ids.member, ids.outsider]]);
  assert.ok(audit.rows[0].count >= 4, 'cada uso válido debe quedar auditado');
});

test('personal ajeno no obtiene convocatorias, actas, acuerdos ni nota privada por rutas directas', async () => {
  const meetings = await request('/api/meetings', sessions.outsider);
  const minutes = await request('/api/minutes', sessions.outsider);
  const directMeeting = await request(`/api/meetings/${ids.planned}`, sessions.outsider);
  const directAgenda = await request(`/api/meetings/${ids.planned}/agenda`, sessions.outsider);
  const directMinute = await request(`/api/minutes/${ids.sentMinute}/versions/1`, sessions.outsider);
  const directAgreement = await request(`/api/agreements/00000000-0000-4000-8000-000000000071`, sessions.outsider);
  const directNote = await request(`/api/private-notes/${ids.note}`, sessions.outsider);
  const agreements = await request('/api/my-agreements', sessions.outsider);
  assert.equal(meetings.status, 200); assert.deepEqual(meetings.data, []);
  assert.equal(minutes.status, 200); assert.deepEqual(minutes.data, []);
  assert.equal(directMeeting.status, 404); assert.doesNotMatch(directMeeting.text, /Punto con documento previo|Convocatoria semanal/);
  assert.equal(directAgenda.status, 403); assert.equal(directMinute.status, 403); assert.equal(directAgreement.status, 404); assert.equal(directNote.status, 403);
  assert.equal(agreements.status, 200); assert.deepEqual(agreements.data, []);
});

test('un miembro solo recibe datos internos de su equipo y ningún rastro del canal privado', async () => {
  const meetings = await request('/api/meetings', sessions.member);
  const agenda = await request(`/api/meetings/${ids.planned}/agenda`, sessions.member);
  const calendar = await request(`/api/meetings/${ids.planned}/calendar.ics`, sessions.member);
  const minutes = await request('/api/minutes', sessions.member);
  const team = await request(`/api/teams/${ids.weekly}`, sessions.member);
  const otherTeam = await request(`/api/teams/${ids.monthly}`, sessions.member);
  const preparation = await request(`/api/teams/${ids.monthly}/preparation`, sessions.member);
  const privateList = await request(`/api/teams/${ids.weekly}/private-notes`, sessions.member);
  const directNote = await request(`/api/private-notes/${ids.note}`, sessions.member);
  assert.equal(meetings.status, 200); assert.ok(meetings.data.length > 0); assert.ok(meetings.data.every(item => item.department_id === ids.weekly));
  assert.equal(agenda.status, 200); assert.equal(agenda.data[0].title, 'Punto con documento previo'); assert.equal(agenda.data[0].document_url, 'https://example.test/previo');
  assert.equal(calendar.status, 200); assert.match(calendar.text, /BEGIN:VEVENT/); assert.match(calendar.text, /Documento antes de la reunión|Punto con documento previo/); assert.match(calendar.text, /https:\/\/example\.test\/previo/);
  assert.equal(minutes.status, 200); assert.ok(minutes.data.every(item => item.department_id === ids.weekly));
  assert.equal(team.status, 200); assert.equal(team.data.canViewInternal, true); assert.equal(team.data.canUsePrivateNotes, undefined); assert.equal(team.data.privateUnreadCount, undefined);
  assert.equal(otherTeam.status, 200); assert.equal(otherTeam.data.canViewInternal, false); assert.equal(otherTeam.data.isPublicOnly, true); assert.equal(otherTeam.data.privateUnreadCount, undefined);
  assert.equal(preparation.status, 403); assert.equal(privateList.status, 403); assert.equal(directNote.status, 403);
  const sentActa = minutes.data.find(item => item.id === '00000000-0000-4000-8000-000000000032');
  assert.ok(sentActa); assert.doesNotMatch(globalThis.buildMinutePrintHtml(sentActa, []), /SECRETO DE PRUEBA/);
});

test('responsable puede vincular nota privada y el envío bloquea acuerdos incompletos', async () => {
  const recipients = await request(`/api/minutes/${ids.sentMinute}/recipients`, sessions.responsible);
  assert.equal(recipients.status, 200); assert.ok(recipients.data.members.some(user => user.id === ids.responsible)); assert.ok(recipients.data.members.some(user => user.id === ids.member)); assert.ok(recipients.data.direction.some(user => user.id === ids.director));
  const note = await request(`/api/teams/${ids.weekly}/private-notes`, sessions.responsible, { method: 'POST', body: { subject: 'Nota creada por test', kind: 'needs_response', message: 'Contenido privado de prueba', meetingId: ids.planned } });
  assert.equal(note.status, 201); assert.equal(note.data.linked_meeting_id, ids.planned);
  const send = await request(`/api/minutes/${ids.incompleteMinute}/send`, sessions.responsible, { method: 'POST', body: {} });
  assert.equal(send.status, 400); assert.equal(send.data.error, 'minute_agreements_incomplete');
  assert.ok(send.data.titles.includes('Acuerdo sin responsable ni fecha'));
  assert.ok(send.data.titles.includes('Acuerdo sin responsable'));
  assert.ok(send.data.titles.includes('Acuerdo sin fecha'));
  const agreements = await request('/api/my-agreements', sessions.member);
  assert.ok(agreements.data.some(item => item.id === '00000000-0000-4000-8000-000000000071' && new Date(item.due_date) < new Date()));
  const prep = await request(`/api/teams/${ids.weekly}/preparation`, sessions.responsible);
  assert.equal(prep.status, 200, JSON.stringify(prep.data));
  assert.ok(prep.data.agreements.some(item => item.content.includes('Acuerdo de prueba vencido')));
});

test('el borrador usa revisión de servidor y devuelve conflicto sin sobrescribir una edición concurrente', async () => {
  await pool.query("UPDATE minutes SET content='Punto pendiente de redactar',status='draft',attendees='Prueba Miembro',summary='',agreements='',pending='',draft_revision=0 WHERE id=$1", ['00000000-0000-4000-8000-000000000031']);
  const first = await request(`/api/meetings/${ids.held}/minutes`, sessions.responsible, { method: 'PATCH', body: { content: '<p>Cambio sesión A</p>', status: 'draft', attendees: 'Prueba Miembro', agreementItems: [], pointResults: [], expectedRevision: 0 } });
  assert.equal(first.status, 200); assert.equal(first.data.draft_revision, 1);
  const conflict = await request(`/api/meetings/${ids.held}/minutes`, sessions.responsibleSecond, { method: 'PATCH', body: { content: '<p>Cambio sesión B</p>', status: 'draft', attendees: 'Prueba Miembro', agreementItems: [], pointResults: [], expectedRevision: 0 } });
  assert.equal(conflict.status, 409); assert.equal(conflict.data.error, 'minute_edit_conflict'); assert.match(conflict.data.latest.content, /Cambio sesión A/);
  const resolved = await request(`/api/meetings/${ids.held}/minutes`, sessions.responsible, { method: 'PATCH', body: { content: '<p>Combinación revisada</p>', status: 'draft', attendees: 'Prueba Miembro', agreementItems: [], pointResults: [], expectedRevision: 1 } });
  assert.equal(resolved.status, 200); assert.equal(resolved.data.draft_revision, 2);
});

test('el autoguardado del navegador muestra la hora de servidor y permite combinar dos sesiones', async () => {
  await pool.query("UPDATE minutes SET content='Punto pendiente de redactar',status='draft',attendees='Prueba Miembro',summary='',agreements='',pending='',draft_revision=0 WHERE id=$1", ['00000000-0000-4000-8000-000000000031']);
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const contexts = [];
  const openActa = async () => { const context = await browser.newContext(); contexts.push(context); await context.addCookies([{ name: 'session', value: sessions.responsible, url: baseUrl, httpOnly: true, secure: false, sameSite: 'Lax' }]); const page = await context.newPage(); const errors = []; const failedResponses = []; const apiContentTypes = []; page.on('pageerror', error => errors.push(error.stack || error.message)); page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); }); page.on('response', response => { if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`); if (response.url().includes('/api/') || /\.(js|css)(\?|$)/.test(response.url())) apiContentTypes.push(`${response.status()} ${response.headers()['content-type']} ${response.url()}`); }); await page.goto(`${baseUrl}/equipos/${ids.weekly}/reuniones?acta=${ids.draftMinute}`); try { await page.waitForFunction(() => document.querySelector('#recordModal')?.classList.contains('open'), null, { timeout: 15000 }); } catch { const session = await page.evaluate(() => fetch('/api/session').then(async response => ({ status: response.status, text: await response.text() }))); throw new Error(JSON.stringify({ url: page.url(), body: (await page.locator('body').innerText()).slice(0, 1000), errors, failedResponses, apiContentTypes, session })); } await page.locator('#recordFields [data-rich-editor="content"]').waitFor(); await page.waitForTimeout(300); return page; };
  try {
    const first = await openActa(); const second = await openActa();
    await first.locator('#recordFields [data-rich-editor="content"]').fill('Guardado desde sesión A');
    await first.waitForFunction(() => /^Guardado a las \d{2}:\d{2}$/.test(document.querySelector('#minuteAutosaveStatus')?.textContent || ''), null, { timeout: 10000 });
    await second.locator('#recordFields [data-rich-editor="content"]').fill('Cambio local de sesión B');
    await second.locator('#minuteConflictPanel').waitFor({ state: 'visible', timeout: 10000 });
    const localChoices = second.locator('#minuteConflictPanel input[value="local"]');
    for (let index = 0; index < await localChoices.count(); index += 1) await localChoices.nth(index).evaluate(input => { input.checked = true; input.dispatchEvent(new Event('change', { bubbles: true })); });
    await second.locator('[data-minute-conflict-apply]').click();
    try { await second.waitForFunction(() => /^Guardado a las \d{2}:\d{2}$/.test(document.querySelector('#minuteAutosaveStatus')?.textContent || ''), null, { timeout: 10000 }); } catch { throw new Error(JSON.stringify({ status: await second.locator('#minuteAutosaveStatus').textContent(), content: await second.locator('[name="content"]').inputValue(), panel: await second.locator('#minuteConflictPanel').count() })); }
    const saved = await request('/api/minutes', sessions.responsible);
    assert.match(saved.data.find(item => item.id === '00000000-0000-4000-8000-000000000031').content, /Cambio local de sesión B/);
  } finally { for (const context of contexts) await context.close(); await browser.close(); }
});

test('el plazo de envío cuenta días lectivos y salta el periodo no lectivo semilla', async () => {
  const minutes = await request('/api/minutes', sessions.director);
  const draft = minutes.data.find(item => item.id === '00000000-0000-4000-8000-000000000031');
  const period = await pool.query('SELECT ends_on FROM school_calendar_periods WHERE id = $1', ['00000000-0000-4000-8000-000000000062']);
  assert.ok(draft?.send_due_date); assert.equal(period.rowCount, 1);
  assert.ok(new Date(draft.send_due_date) > new Date(period.rows[0].ends_on), 'el plazo debe pasar el periodo no lectivo completo');
});

test('la serie semanal omite los periodos no lectivos y devuelve las fechas omitidas', async () => {
  const start = new Date(Date.now() + 3 * 86400000); const end = new Date(start.getTime() + 60 * 60000);
  const series = await request('/api/meetings', sessions.responsible, { method: 'POST', body: { departmentId: ids.weekly, title: 'Serie lectiva sintética', startsAt: start.toISOString(), endsAt: end.toISOString(), location: 'Sala de prueba', series: true, agendaItems: [] } });
  assert.equal(series.status, 201, JSON.stringify(series.data)); assert.ok(series.data.skippedDates?.length); assert.ok(new Date(series.data.starts_at) > start);
});

test('el corte del orden del día es configurable y se aplica en el servidor', async () => {
  const team = await request(`/api/teams/${ids.weekly}`, sessions.responsible);
  assert.equal(team.data.agenda_cutoff_days, 1);
  const closed = await request(`/api/teams/${ids.weekly}/cycle-settings`, sessions.responsible, { method: 'PATCH', body: { agendaCutoffDays: 8 } });
  assert.equal(closed.status, 200); assert.equal(closed.data.agenda_cutoff_days, 8);
  const rejectedProposal = await request(`/api/meetings/${ids.planned}/agenda-items`, sessions.member, { method: 'POST', body: { title: 'Tarde de más' } });
  assert.equal(rejectedProposal.status, 409); assert.equal(rejectedProposal.data.error, 'meeting_agenda_closed');
  await request(`/api/teams/${ids.weekly}/cycle-settings`, sessions.responsible, { method: 'PATCH', body: { agendaCutoffDays: 1 } });
  const acceptedProposal = await request(`/api/meetings/${ids.planned}/agenda-items`, sessions.member, { method: 'POST', body: { title: 'Punto propuesto en plazo' } });
  assert.equal(acceptedProposal.status, 201); assert.equal(acceptedProposal.data.proposed_by, ids.member);
});

test('dirección ve todos los equipos y notas, pero no edita ni envía actas ajenas', async () => {
  const meetings = await request('/api/meetings', sessions.director);
  const minutes = await request('/api/minutes', sessions.director);
  const notes = await request('/api/direction/private-notes', sessions.director);
  const edit = await request(`/api/meetings/${ids.held}/minutes`, sessions.director, { method: 'PATCH', body: { content: 'No autorizado', expectedRevision: 0 } });
  const send = await request(`/api/minutes/${ids.incompleteMinute}/send`, sessions.director, { method: 'POST', body: {} });
  assert.equal(meetings.status, 200); assert.ok(meetings.data.some(item => item.id === ids.planned)); assert.ok(meetings.data.some(item => item.id === ids.sentMeeting));
  assert.equal(minutes.status, 200); assert.ok(minutes.data.some(item => item.id === ids.sentMinute));
  assert.equal(notes.status, 200); assert.ok(notes.data.some(item => item.id === ids.note));
  assert.equal(edit.status, 403); assert.equal(send.status, 403);
});

test('PDF oficial incluye plantilla y metadatos, y su renderizador excluye notas/transcripción', async () => {
  const minutes = await request('/api/minutes', sessions.director);
  const record = minutes.data.find(item => item.id === ids.sentMinute);
  const linkedPrivateNote = await request(`/api/private-notes/${ids.note}`, sessions.director);
  assert.ok(record); assert.equal(record.department_id, ids.weekly);
  assert.equal(linkedPrivateNote.status, 200); assert.equal(linkedPrivateNote.data.linked_minute_id, ids.sentMinute); assert.match(linkedPrivateNote.data.subject, /SECRETO DE PRUEBA/);
  const html = globalThis.buildMinutePrintHtml(record, []);
  assert.match(html, /Equipo de prueba semanal/); assert.match(html, /Versión:<\/b> 1/);
  assert.match(html, /Contenido del acta enviada/); assert.match(html, /Acuerdo sintético vencido/);
  assert.doesNotMatch(html, /SECRETO DE PRUEBA|private_note|audio_url|transcript/i);
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  try { const page = await browser.newPage(); await page.setContent(html, { waitUntil: 'load' }); const pdf = await page.pdf({ format: 'A4', printBackground: true }); assert.ok(pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))); assert.ok(pdf.length > 1000, 'la impresión debe producir un PDF no vacío'); } finally { await browser.close(); }
});
