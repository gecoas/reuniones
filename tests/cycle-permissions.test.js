import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { chromium } from 'playwright';
import '../minute-pdf.js';

const baseUrl = process.env.TEST_BASE_URL || process.env.APP_URL || 'http://127.0.0.1:8089';
const secret = process.env.TEST_IMPERSONATION_SECRET;
const mailpitUrl = process.env.MAILPIT_URL || 'http://127.0.0.1:8025';
const ids = {
  director: '00000000-0000-4000-8000-000000000001', responsible: '00000000-0000-4000-8000-000000000002',
  member: '00000000-0000-4000-8000-000000000003', outsider: '00000000-0000-4000-8000-000000000004',
  weekly: '00000000-0000-4000-8000-000000000011', monthly: '00000000-0000-4000-8000-000000000012',
  planned: '00000000-0000-4000-8000-000000000021', held: '00000000-0000-4000-8000-000000000022',
  sentMeeting: '00000000-0000-4000-8000-000000000023', incompleteMeeting: '00000000-0000-4000-8000-000000000024',
  draftMinute: '00000000-0000-4000-8000-000000000031',
  sentMinute: '00000000-0000-4000-8000-000000000032', incompleteMinute: '00000000-0000-4000-8000-000000000033',
  note: '00000000-0000-4000-8000-000000000041', calendarPeriod: '00000000-0000-4000-8000-000000000062', overdueAgreement: '00000000-0000-4000-8000-000000000071',
  incompleteAgreement: '00000000-0000-4000-8000-000000000072', missingOwnerAgreement: '00000000-0000-4000-8000-000000000073',
  missingDateAgreement: '00000000-0000-4000-8000-000000000074'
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

test('migrar una minute_versions preexistente restaura GET /api/minutes', async () => {
  await pool.query('ALTER TABLE minute_versions DROP COLUMN IF EXISTS postponements_confirmed');
  const legacyResponse = await request('/api/minutes', sessions.responsible);
  assert.equal(legacyResponse.status, 500);
  assert.equal(legacyResponse.data.error, 'internal_error');
  assert.match(legacyResponse.data.reference, /^[0-9a-f-]{36}$/i);

  const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
  await pool.query(schema);
  const migratedResponse = await request('/api/minutes', sessions.responsible);
  assert.equal(migratedResponse.status, 200, JSON.stringify(migratedResponse.data));
  assert.ok(Array.isArray(migratedResponse.data));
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
test('desde el acta se puede reprogramar el acuerdo anterior con motivo y queda en la versión editada', async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] }); const context = await browser.newContext();
  try { await context.addCookies([{ name: 'session', value: sessions.responsible, url: baseUrl, httpOnly: true, secure: false, sameSite: 'Lax' }]); const page = await context.newPage(); await page.goto(`${baseUrl}/equipos/${ids.weekly}/reuniones?acta=${ids.draftMinute}`); await page.waitForFunction(() => document.querySelector('#recordModal')?.classList.contains('open'), null, { timeout: 10000 }); await page.locator('#minutePreviousAgreementActions').waitFor({ state: 'visible', timeout: 10000 }); const newDue = new Date(Date.now() + 16 * 86400000).toISOString().slice(0, 10); let promptIndex = 0; page.on('dialog', async dialog => { if (dialog.type() === 'prompt') await dialog.accept(promptIndex++ === 0 ? newDue : 'Pendiente de respuesta externa'); else await dialog.accept(); }); await page.locator('[data-minute-previous-reprogram]').first().click(); await page.waitForFunction(() => document.querySelector('#recordFields [data-rich-editor="content"]')?.innerText.includes('Pendiente de respuesta externa')); const history = await request(`/api/agreements/${ids.overdueAgreement}/history`, sessions.responsible); assert.equal(history.status,200,JSON.stringify(history.data)); assert.ok(history.data.some(item => item.action === 'due_date_changed' && item.reason === 'Pendiente de respuesta externa')); } finally { await context.close(); await browser.close(); }
});
test('preparación permite cerrar y reprogramar acuerdos, dejando la decisión en la siguiente acta', async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] }); const context = await browser.newContext();
  try { await context.addCookies([{ name: 'session', value: sessions.responsible, url: baseUrl, httpOnly: true, secure: false, sameSite: 'Lax' }]); const page = await context.newPage(); await page.goto(`${baseUrl}/equipos/${ids.weekly}/resumen`); await page.locator('[data-team-new-meeting]').first().waitFor({ timeout: 10000 }); await page.locator('[data-team-new-meeting]').first().click(); await page.waitForFunction(() => document.querySelector('#modal')?.classList.contains('open'), null, { timeout: 10000 }); await page.locator('#meetingPreparationActions').waitFor({ state: 'visible', timeout: 10000 }); const selectedId = await page.locator('[data-preparation-agreement-reprogram]').first().getAttribute('data-preparation-agreement-reprogram'); const newDue = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10); let promptIndex = 0; page.on('dialog', async dialog => { if (dialog.type() === 'prompt') await dialog.accept(promptIndex++ === 0 ? newDue : 'Documento externo pendiente'); else await dialog.accept(); }); await page.locator('[data-preparation-agreement-reprogram]').first().click(); await page.waitForFunction(() => document.querySelector('#meetingAgenda')?.value.includes('Documento externo pendiente')); await page.locator(`[data-preparation-agreement-done="${selectedId}"]`).click(); await page.waitForFunction(() => document.querySelector('#meetingAgenda')?.value.includes('Acuerdo cerrado como hecho')); const history = await request(`/api/agreements/${selectedId}/history`, sessions.responsible); assert.equal(history.status,200,JSON.stringify(history.data)); assert.ok(history.data.some(item => item.action === 'due_date_changed' && item.reason === 'Documento externo pendiente')); assert.ok(history.data.some(item => item.action === 'status_changed' && item.new_status === 'done')); } finally { await context.close(); await browser.close(); }
});
test('un punto aplazado reaparece como propuesta en la siguiente convocatoria con su origen', async () => {
  const proposed = await request(`/api/meetings/${ids.planned}/agenda-items`, sessions.responsible, { method: 'POST', body: { title: 'Punto que se aplaza', note: 'Nota previa', documentUrl: 'https://example.test/aplazado' } }); assert.equal(proposed.status, 201);
  const saved = await request(`/api/meetings/${ids.planned}/minutes`, sessions.responsible, { method: 'PATCH', body: { content: '<p>Punto aplazado</p>', status: 'draft', attendees: 'Prueba Responsable: Presente', attendance: [{ userId: ids.responsible, status: 'present' }, { userId: ids.member, status: 'present' }], agreementItems: [], pointResults: [{ agendaItemId: proposed.data.id, title: proposed.data.title, outcome: 'postponed', postponementReason: 'Falta documentación' }], postponementsConfirmed: true, expectedRevision: null } }); assert.equal(saved.status, 200);
  const preparation = await request(`/api/teams/${ids.weekly}/preparation`, sessions.responsible); assert.ok(preparation.data.postponedPoints.some(point => point.title === 'Punto que se aplaza'));
  const startsAt = new Date(Date.now() + 14 * 86400000); const next = await request('/api/meetings', sessions.responsible, { method: 'POST', body: { departmentId: ids.weekly, title: 'Siguiente reunión tras aplazamiento', startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 3600000).toISOString(), location: 'Sala test', series: false, agendaItems: [], postponedPoints: preparation.data.postponedPoints } }); assert.equal(next.status, 201);
  const agenda = await request(`/api/meetings/${next.data.id}/agenda`, sessions.responsible); const postponed = agenda.data.find(item => item.origin === 'postponed'); assert.ok(postponed); assert.match(postponed.title, /Punto que se aplaza/); assert.equal(postponed.source_meeting_id, ids.planned);
  const refreshed = await request(`/api/teams/${ids.weekly}/preparation`, sessions.responsible); assert.equal(refreshed.data.postponedPoints.some(point => point.title === 'Punto que se aplaza'), false);
});

test('reprogramar pide motivo y el historial conserva fecha, estado, autor y hora', async () => {
  const agreementId = '00000000-0000-4000-8000-000000000071'; const oldDue = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10); const newDue = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  await pool.query('DELETE FROM minute_agreement_events WHERE minute_id=$1', [ids.sentMinute]); await pool.query("UPDATE minute_agreements SET status='pending',due_date=$1,outcome_note='',completed_at=NULL,completed_by=NULL WHERE id=$2", [oldDue, agreementId]);
  const noReason = await request(`/api/agreements/${agreementId}`, sessions.responsible, { method: 'PATCH', body: { dueDate: newDue } }); assert.equal(noReason.status, 400); assert.equal(noReason.data.error, 'agreement_reprogram_reason_required');
  const reprogrammed = await request(`/api/agreements/${agreementId}`, sessions.responsible, { method: 'PATCH', body: { dueDate: newDue, reason: 'Dependencia externa aún no resuelta' } }); assert.equal(reprogrammed.status, 200);
  const closed = await request(`/api/agreements/${agreementId}/status`, sessions.member, { method: 'PATCH', body: { status: 'done' } }); assert.equal(closed.status, 200); assert.ok(closed.data.completed_at); assert.equal(closed.data.completed_by, ids.member);
  const history = await request(`/api/agreements/${agreementId}/history`, sessions.responsible); assert.equal(history.status, 200); assert.ok(history.data.some(item => item.action === 'due_date_changed' && item.reason === 'Dependencia externa aún no resuelta' && item.actor_id === ids.responsible)); assert.ok(history.data.some(item => item.action === 'status_changed' && item.new_status === 'done' && item.actor_id === ids.member));
});
test('corrección versionada avisa al responsable del acuerdo y mantiene lecturas por versión', async () => {
  await fetch(`${mailpitUrl}/api/v1/messages`, { method: 'DELETE' }); await pool.query("UPDATE minutes SET status='sent',version_number=1,draft_revision=0,content='Acta original',attendees='Prueba Responsable',summary='Resumen',agreements='',pending='',sent_at=now()-interval '2 days' WHERE id=$1", [ids.sentMinute]); await pool.query("UPDATE minute_agreements SET content='Acuerdo original',assigned_to=$1,due_date=CURRENT_DATE-1,status='pending',outcome_note='',completed_at=NULL,completed_by=NULL WHERE id=$2", [ids.member, '00000000-0000-4000-8000-000000000071']);
  const directEdit = await request(`/api/meetings/${ids.sentMeeting}/minutes`, sessions.responsible, { method: 'PATCH', body: { content: '<p>Edición directa prohibida</p>', status: 'draft', expectedRevision: 0 } }); assert.equal(directEdit.status, 409); assert.equal(directEdit.data.error, 'minute_read_only');
  const correction = await request(`/api/meetings/${ids.sentMeeting}/minutes`, sessions.responsible, { method: 'PATCH', body: { content: '<p>Acta corregida</p>', status: 'draft', attendees: 'Prueba Responsable: Presente', summary: '<p>Resumen corregido</p>', agreements: '<p>Acuerdo actualizado</p>', pending: '', agreementItems: [{ content: 'Acuerdo actualizado', assignedTo: ids.member, dueDate: new Date(Date.now() + 12 * 86400000).toISOString().slice(0,10), objectiveId: null, status: 'pending', outcomeNote: '' }], pointResults: [], postponementsConfirmed: true, newVersion: true, correctionReason: 'Se corrigió el plazo acordado', expectedRevision: 0 } });
  assert.equal(correction.status, 200); assert.equal(correction.data.version_number, 2); assert.equal(correction.data.status, 'draft');
  const historic = await request(`/api/minutes/${ids.sentMinute}/versions/1`, sessions.member); assert.equal(historic.status, 200); assert.equal(historic.data.historical, true); assert.equal(historic.data.status, 'sent');
  const mailbox = await fetch(`${mailpitUrl}/api/v1/messages`).then(response => response.json()); const agreementNotice = (mailbox.messages || []).find(message => /Acuerdo actualizado/.test(message.Subject)); assert.ok(agreementNotice); const agreementDetail = await fetch(`${mailpitUrl}/api/v1/message/${agreementNotice.ID}`).then(response => response.json()); const agreementBody = `${agreementDetail.Text || ''} ${agreementDetail.HTML || ''}`; assert.match(agreementBody, /\/equipos\//); assert.doesNotMatch(agreementBody, /Acuerdo actualizado|Acta corregida/);
  await pool.query("UPDATE minutes SET audio_url='temporary-audio-reference' WHERE id=$1", [ids.sentMinute]); const sent = await request(`/api/minutes/${ids.sentMinute}/send`, sessions.responsible, { method: 'POST', body: {} }); assert.equal(sent.status, 200); assert.equal(sent.data.version_number, 2); assert.equal(sent.data.audio_url, null);
  const sentMail = await fetch(`${mailpitUrl}/api/v1/messages`).then(response => response.json()); const actaNotice = (sentMail.messages || []).find(message => /Acta reunión Equipo de/.test(message.Subject)); assert.ok(actaNotice); const actaDetail = await fetch(`${mailpitUrl}/api/v1/message/${actaNotice.ID}`).then(response => response.json()); const actaBody = `${actaDetail.Text || ''} ${actaDetail.HTML || ''}`; assert.match(actaBody, /\/equipos\//); assert.doesNotMatch(actaBody, /Acta corregida|Acuerdo actualizado|Resumen corregido/);
  const members = await request(`/api/minutes/${ids.sentMinute}/read`, sessions.member, { method: 'POST', body: {} }); assert.equal(members.status, 204);
  const readerList = await request(`/api/minutes/${ids.sentMinute}/readers`, sessions.responsible); assert.equal(readerList.status, 200); assert.ok(readerList.data.find(reader => reader.id === ids.member).read_at); assert.equal(readerList.data.find(reader => reader.id === ids.responsible).read_at, null);
  const reminder = await request(`/api/minutes/${ids.sentMinute}/remind-readers`, sessions.responsible, { method: 'POST', body: {} }); assert.equal(reminder.status, 200); assert.equal(reminder.data.reminded, 1); const reminderMailbox = await fetch(`${mailpitUrl}/api/v1/messages`).then(response => response.json()); const readReminder = (reminderMailbox.messages || []).find(message => /Recordatorio de lectura de acta/.test(message.Subject)); assert.ok(readReminder); const reminderDetail = await fetch(`${mailpitUrl}/api/v1/message/${readReminder.ID}`).then(response => response.json()); const reminderBody = `${reminderDetail.Text || ''} ${reminderDetail.HTML || ''}`; assert.match(reminderBody, /\/equipos\//); assert.doesNotMatch(reminderBody, /Acta corregida|Acuerdo actualizado|Contenido/);
  const refreshed = await request('/api/minutes', sessions.responsible); assert.equal(refreshed.data.find(item => item.id === ids.sentMinute).read_at_current_version, false);
  const memberRefreshed = await request('/api/minutes', sessions.member); assert.equal(memberRefreshed.data.find(item => item.id === ids.sentMinute).read_at_current_version, true);
});
test('secretario/a edita su borrador, pasa asistencia y solo envía con delegación', async () => {
  const memberDraft = await request(`/api/meetings/${ids.held}/minutes`, sessions.member, { method: 'PATCH', body: { content: '<p>Acta del secretario de prueba</p>', status: 'draft', attendees: 'Prueba Miembro: Presente; Prueba Responsable: Ausente justificado', attendance: [{ userId: ids.member, status: 'present' }, { userId: ids.responsible, status: 'excused_absent' }], agreementItems: [], pointResults: [], expectedRevision: 0 } });
  assert.equal(memberDraft.status, 200); assert.equal(memberDraft.data.draft_revision, 1);
  const assigned = await request('/api/meetings', sessions.member); assert.equal(assigned.data.find(item => item.id === ids.held).secretary_id, ids.member);
  const notDelegated = await request(`/api/minutes/${ids.draftMinute}/send`, sessions.member, { method: 'POST', body: {} }); assert.equal(notDelegated.status, 403);
  const managerDelegation = await request(`/api/meetings/${ids.held}/minutes`, sessions.responsible, { method: 'PATCH', body: { content: '<p>Acta revisada</p>', status: 'review', attendees: 'Prueba Miembro: Presente; Prueba Responsable: Ausente justificado', attendance: [{ userId: ids.member, status: 'present' }, { userId: ids.responsible, status: 'excused_absent' }], agreementItems: [], pointResults: [], secretaryId: ids.member, secretaryCanSend: true, expectedRevision: 1 } });
  assert.equal(managerDelegation.status, 200);
  const delegatedMeeting = await request('/api/meetings', sessions.member); assert.equal(delegatedMeeting.data.find(item => item.id === ids.held).secretary_can_send, true);
  const delegated = await request(`/api/minutes/${ids.draftMinute}/send`, sessions.member, { method: 'POST', body: {} }); assert.equal(delegated.status, 200); assert.equal(delegated.data.status, 'sent');
  const readBack = await request('/api/minutes', sessions.responsible); const attendance = readBack.data.find(item => item.id === ids.draftMinute).attendance_items; assert.equal(attendance.find(item => item.user_id === ids.member).status, 'present'); assert.equal(attendance.find(item => item.user_id === ids.responsible).status, 'excused_absent');
});
test('mover/reunión y recordatorio previo se capturan en Mailpit sin texto del orden del día', async () => {
  await fetch(`${mailpitUrl}/api/v1/messages`, { method: 'DELETE' }); await pool.query("UPDATE meetings SET status='planned',status_reason='' WHERE id=$1", [ids.planned]); await pool.query('DELETE FROM meeting_reminder_log WHERE meeting_id=$1', [ids.planned]);
  const nextLective = await pool.query(`SELECT to_char(day::date,'YYYY-MM-DD') AS d FROM generate_series((now() AT TIME ZONE 'Europe/Madrid')::date + 1,(now() AT TIME ZONE 'Europe/Madrid')::date + 30,interval '1 day') day WHERE EXTRACT(ISODOW FROM day)<6 AND NOT EXISTS (SELECT 1 FROM school_calendar_periods p WHERE p.school_year=$1 AND day::date BETWEEN p.starts_on AND p.ends_on) ORDER BY day LIMIT 1`, ['2026-2027']);
  assert.equal(nextLective.rowCount, 1); const targetDate = nextLective.rows[0].d; const startsAt = new Date(`${targetDate}T10:00:00Z`); const endsAt = new Date(startsAt.getTime() + 60 * 60000);
  const noReason = await request(`/api/meetings/${ids.planned}`, sessions.responsible, { method: 'PATCH', body: { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() } }); assert.equal(noReason.status, 400); assert.equal(noReason.data.error, 'meeting_change_reason_required');
  const moved = await request(`/api/meetings/${ids.planned}`, sessions.responsible, { method: 'PATCH', body: { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), statusReason: 'Cambio por prueba de flujo' } }); assert.equal(moved.status, 200);
  const movedMessages = await fetch(`${mailpitUrl}/api/v1/messages`).then(response => response.json()); assert.ok((movedMessages.messages || []).some(message => /Reunión movida/.test(message.Subject)));
  const trigger = await fetch(`${baseUrl}/__test/meeting-reminders`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Test-Impersonation-Secret': secret }, body: JSON.stringify({ email: emails.responsible }) }); assert.equal(trigger.status, 200); assert.equal((await trigger.json()).sent, 2);
  const mailbox = await fetch(`${mailpitUrl}/api/v1/messages`).then(response => response.json()); const reminder = (mailbox.messages || []).find(message => /Recordatorio de reunión/.test(message.Subject)); assert.ok(reminder); const detail = await fetch(`${mailpitUrl}/api/v1/message/${reminder.ID}`).then(response => response.json()); const body = `${detail.Text || ''} ${detail.HTML || ''}`; assert.match(body, /Equipo de prueba semanal/); assert.match(body, /\/equipos\//); assert.doesNotMatch(body, /Punto con documento previo|SECRETO DE PRUEBA|Contenido privado/);
  const cancelled = await request(`/api/meetings/${ids.incompleteMeeting}`, sessions.responsible, { method: 'PATCH', body: { status: 'cancelled', statusReason: 'Cancelación por prueba de flujo' } }); assert.equal(cancelled.status, 200); const notices = await fetch(`${mailpitUrl}/api/v1/messages`).then(response => response.json()); assert.ok((notices.messages || []).some(message => /Reunión cancelada/.test(message.Subject)));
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
  await pool.query('UPDATE meetings SET secretary_id=$1,secretary_can_send=FALSE WHERE id=$2', [ids.member,ids.held]);
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const contexts = [];
  const openActa = async () => { const context = await browser.newContext(); contexts.push(context); await context.addCookies([{ name: 'session', value: sessions.responsible, url: baseUrl, httpOnly: true, secure: false, sameSite: 'Lax' }]); const page = await context.newPage(); const errors = []; const failedResponses = []; const apiContentTypes = []; page.on('pageerror', error => errors.push(error.stack || error.message)); page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); }); page.on('response', response => { if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`); if (response.url().includes('/api/') || /\.(js|css)(\?|$)/.test(response.url())) apiContentTypes.push(`${response.status()} ${response.headers()['content-type']} ${response.url()}`); }); await page.goto(`${baseUrl}/equipos/${ids.weekly}/reuniones?acta=${ids.draftMinute}`); try { await page.waitForFunction(() => document.querySelector('#recordModal')?.classList.contains('open'), null, { timeout: 15000 }); } catch { const session = await page.evaluate(() => fetch('/api/session').then(async response => ({ status: response.status, text: await response.text() }))); throw new Error(JSON.stringify({ url: page.url(), body: (await page.locator('body').innerText()).slice(0, 1000), errors, failedResponses, apiContentTypes, session })); } await page.locator('#recordFields [data-rich-editor="content"]').waitFor(); await page.waitForTimeout(300); return page; };
  try {
    const first = await openActa(); const second = await openActa();
    assert.equal(await first.locator('#attendeeChips [name="attendanceStatus"]').count(), 2); assert.equal(await first.locator(`[data-attendance-user="${ids.member}"]`).inputValue(), 'present'); assert.equal(await first.locator(`[data-attendance-user="${ids.responsible}"]`).inputValue(), 'excused_absent'); assert.equal(await first.locator('#minuteSecretary').inputValue(), ids.member); assert.equal(await first.locator('#minuteSecretaryCanSend').isChecked(), false);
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
test('abrir un acta precarga el punto propuesto, su nota y el documento previo', async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext();
  try { await context.addCookies([{ name: 'session', value: sessions.responsible, url: baseUrl, httpOnly: true, secure: false, sameSite: 'Lax' }]); const page = await context.newPage(); await page.goto(baseUrl); await page.locator('#newMinute').waitFor({ timeout: 10000 }); await page.locator('#newMinute').click(); await page.waitForFunction(() => document.querySelector('#recordModal')?.classList.contains('open'), null, { timeout: 10000 }); await page.locator('#recordFields [name="meetingId"]').selectOption(ids.planned); await page.waitForFunction(() => document.querySelector('#recordFields [data-rich-editor="content"] a[href="https://example.test/previo"]'), null, { timeout: 10000 }); const content = await page.locator('#recordFields [data-rich-editor="content"]').innerText(); assert.match(content, /Punto con documento previo/); assert.match(content, /Revisar el documento antes de la reunión/); assert.match(content, /Documento previo/); assert.match(await page.locator('#minuteDocumentVisibilityNote').innerText(), /equipo y dirección/); } finally { await context.close(); await browser.close(); }
});
test('el enlace documental queda congelado dentro de la versión del acta', async () => {
  await pool.query('DELETE FROM minutes WHERE meeting_id=$1', [ids.planned]); await pool.query("UPDATE meetings SET status='planned' WHERE id=$1", [ids.planned]);
  const agenda = await request(`/api/meetings/${ids.planned}/agenda`, sessions.responsible); const point = agenda.data.find(item => item.document_url); assert.ok(point);
  const content = `<p><strong>${point.title}</strong> — ${point.note} · <a href="${point.document_url}">Documento previo</a></p>`;
  const pointResults = agenda.data.map(item => ({ agendaItemId: item.id, title: item.title, outcome: 'agreed', postponementReason: '' })); const saved = await request(`/api/meetings/${ids.planned}/minutes`, sessions.responsible, { method: 'PATCH', body: { content, status: 'draft', attendees: 'Prueba Responsable: Presente', agreementItems: [], pointResults, postponementsConfirmed: true, expectedRevision: null } }); assert.equal(saved.status, 200);
  const sent = await request(`/api/minutes/${saved.data.id}/send`, sessions.responsible, { method: 'POST', body: {} }); assert.equal(sent.status, 200, JSON.stringify(sent.data));
  const corrected = await request(`/api/meetings/${ids.planned}/minutes`, sessions.responsible, { method: 'PATCH', body: { content: `${content}<p>Corrección de formato</p>`, status: 'draft', attendees: 'Prueba Responsable: Presente', agreementItems: [], pointResults, postponementsConfirmed: true, newVersion: true, correctionReason: 'Se añadió una nota de formato', expectedRevision: saved.data.draft_revision } }); assert.equal(corrected.status, 200); assert.equal(corrected.data.version_number, 2);
  const oldVersion = await request(`/api/minutes/${saved.data.id}/versions/1`, sessions.member); assert.equal(oldVersion.status, 200); assert.match(oldVersion.data.content, /https:\/\/example\.test\/previo/); assert.match(oldVersion.data.content, /Punto con documento previo/);
});
test('en móvil el acta cabe en viewport estrecho y la confirmación de lectura sigue accesible', async () => {
  await pool.query('DELETE FROM minute_reads WHERE minute_id=$1 AND version_number=2 AND user_id=$2', [ids.sentMinute, ids.member]);
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] }); const context = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 1 });
  try { await context.addCookies([{ name: 'session', value: sessions.member, url: baseUrl, httpOnly: true, secure: false, sameSite: 'Lax' }]); const page = await context.newPage(); await page.goto(`${baseUrl}/equipos/${ids.weekly}/reuniones?acta=${ids.sentMinute}`); await page.waitForFunction(() => document.querySelector('#recordModal')?.classList.contains('open'), null, { timeout: 10000 }); await page.waitForTimeout(300); const widths = await page.evaluate(() => ({ viewport: window.innerWidth, document: document.documentElement.scrollWidth, modal: document.querySelector('#recordModal .record-modal')?.scrollWidth, modalClient: document.querySelector('#recordModal .record-modal')?.clientWidth, overflow: [...document.querySelectorAll('body *')].filter(node => node.scrollWidth > node.clientWidth + 2).map(node => `${node.tagName.toLowerCase()}#${node.id}.${String(node.className).replaceAll(' ','')}:${node.scrollWidth}/${node.clientWidth}`).slice(0,20) })); assert.ok(widths.document <= widths.viewport, JSON.stringify(widths)); assert.ok(widths.modal <= widths.modalClient, JSON.stringify(widths)); assert.equal(await page.locator('#confirmMinuteRead').isVisible(), true); await page.locator('#confirmMinuteRead').click(); await page.waitForFunction(() => document.querySelector('#confirmMinuteRead')?.hidden === true); } finally { await context.close(); await browser.close(); }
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

test('responsable crea reuniones sueltas y series con y sin calendario en cadencias estándar', async () => {
  const period = await pool.query('SELECT school_year,title,starts_on,ends_on,created_by FROM school_calendar_periods WHERE id=$1', [ids.calendarPeriod]);
  assert.equal(period.rowCount, 1);
  const savedPeriod = period.rows[0];
  const cadence = await pool.query('SELECT cadence FROM departments WHERE id=$1', [ids.weekly]);
  const originalCadence = cadence.rows[0].cadence;
  const dateKey = value => value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  const weekday = value => {
    const date = new Date(`${dateKey(value)}T10:00:00.000Z`);
    while (date.getUTCDay() === 0 || date.getUTCDay() === 6) date.setUTCDate(date.getUTCDate() + 1);
    return date;
  };
  const createMeeting = async ({ title, startsAt, series }) => request('/api/meetings', sessions.responsible, { method: 'POST', body: { departmentId: ids.weekly, title, startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 60 * 60000).toISOString(), location: 'Sala test', series, agendaItems: [] } });
  const assertMeetingAndMinutesLoad = async (result, title) => {
    assert.equal(result.status, 201, `${title}: ${JSON.stringify(result.data)}`);
    const list = await request('/api/meetings', sessions.responsible);
    assert.equal(list.status, 200); assert.ok(list.data.some(meeting => meeting.id === result.data.id));
    const minutes = await request('/api/minutes', sessions.responsible);
    assert.equal(minutes.status, 200, `${title}: GET /api/minutes ${JSON.stringify(minutes.data)}`);
  };
  try {
    const inPeriodStart = weekday(savedPeriod.starts_on);
    assert.ok(dateKey(inPeriodStart) <= dateKey(savedPeriod.ends_on), 'el periodo semilla debe contener al menos un día lectivo');
    await assertMeetingAndMinutesLoad(await createMeeting({ title: 'Reunión suelta con calendario', startsAt: inPeriodStart, series: false }), 'reunión suelta con calendario');

    const cadences = ['weekly', 'biweekly', 'monthly', 'quarterly', 'none'];
    const afterPeriod = new Date(`${dateKey(savedPeriod.ends_on)}T10:00:00.000Z`); afterPeriod.setUTCDate(afterPeriod.getUTCDate() + 1);
    const withCalendarStart = weekday(afterPeriod);
    for (const teamCadence of cadences) {
      await pool.query('UPDATE departments SET cadence=$1 WHERE id=$2', [teamCadence, ids.weekly]);
      await assertMeetingAndMinutesLoad(await createMeeting({ title: `Serie con calendario ${teamCadence}`, startsAt: withCalendarStart, series: true }), `serie con calendario ${teamCadence}`);
    }

    await pool.query('DELETE FROM school_calendar_periods WHERE id=$1', [ids.calendarPeriod]);
    const noCalendarStart = weekday(new Date(Date.now() + 10 * 86400000));
    await assertMeetingAndMinutesLoad(await createMeeting({ title: 'Reunión suelta sin calendario', startsAt: noCalendarStart, series: false }), 'reunión suelta sin calendario');
    for (const teamCadence of cadences) {
      await pool.query('UPDATE departments SET cadence=$1 WHERE id=$2', [teamCadence, ids.weekly]);
      await assertMeetingAndMinutesLoad(await createMeeting({ title: `Serie sin calendario ${teamCadence}`, startsAt: noCalendarStart, series: true }), `serie sin calendario ${teamCadence}`);
    }
  } finally {
    await pool.query('UPDATE departments SET cadence=$1 WHERE id=$2', [originalCadence, ids.weekly]);
    await pool.query(`INSERT INTO school_calendar_periods (id,school_year,title,starts_on,ends_on,created_by) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO UPDATE SET school_year=EXCLUDED.school_year,title=EXCLUDED.title,starts_on=EXCLUDED.starts_on,ends_on=EXCLUDED.ends_on,created_by=EXCLUDED.created_by`, [ids.calendarPeriod, savedPeriod.school_year, savedPeriod.title, savedPeriod.starts_on, savedPeriod.ends_on, savedPeriod.created_by]);
  }
});

test('crear una reunión diferencia el guardado de un fallo al refrescar el resumen', async () => {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    await context.addCookies([{ name: 'session', value: sessions.responsible, url: baseUrl, httpOnly: true, secure: false, sameSite: 'Lax' }]);
    const page = await context.newPage();
    let failMinutesRefresh = false;
    const observedResponses = [];
    page.on('response', response => { const url = new URL(response.url()); if (url.pathname.startsWith('/api/')) observedResponses.push(`${response.status()} ${url.pathname}`); });
    await page.route('**/api/minutes', route => failMinutesRefresh ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'internal_error', reference: 'test-reference' }) }) : route.continue());
    await page.goto(baseUrl);
    await page.locator('#newMeeting').click();
    await page.waitForFunction(() => document.querySelector('#modal')?.classList.contains('open'));
    await page.locator('#meetingDepartment').selectOption(ids.weekly);
    const title = 'Reunión UI de prueba tras error de refresco';
    await page.locator('#meetingTitle').fill(title);
    await page.locator('#meetingDate').fill(new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10));
    await page.locator('#meetingTime').fill('10:00');
    await page.locator('#meetingEndTime').fill('11:00');
    failMinutesRefresh = true;
    await page.locator('#saveMeeting').evaluate(button => button.click());
    try { await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('falló la actualización del resumen'), null, { timeout: 10000 }); } catch (error) { const state = await page.evaluate(() => ({ toast: document.querySelector('#toast')?.textContent, modalOpen: document.querySelector('#modal')?.classList.contains('open'), formValid: document.querySelector('#meetingForm')?.checkValidity() })); throw new Error(`${error.message}; state=${JSON.stringify(state)}; responses=${JSON.stringify(observedResponses)}`); }
    assert.match(await page.locator('#toast').innerText(), /Reunión creada, pero falló la actualización del resumen \(incidencia test-reference\)/);
    const meetings = await request('/api/meetings', sessions.responsible);
    assert.ok(meetings.data.some(meeting => meeting.title === title), 'el aviso debe indicar que la reunión se creó aunque falle la recarga');
  } finally { await context.close(); await browser.close(); }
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

test('el corte bloquea a miembros, pero permite al responsable y al secretario editar antes de la reunión', async () => {
  const team = await pool.query('SELECT agenda_cutoff_days FROM departments WHERE id=$1', [ids.weekly]);
  const originalCutoff = team.rows[0].agenda_cutoff_days;
  const meetingId = ids.planned;
  const originalMeeting = await pool.query('SELECT location,secretary_id FROM meetings WHERE id=$1', [meetingId]);
  const originalLocation = originalMeeting.rows[0].location;
  const originalSecretary = originalMeeting.rows[0].secretary_id;
  const originalAgendaRows = await pool.query('SELECT title,position,proposed_by,origin,source_meeting_id,note,document_url FROM agenda_items WHERE meeting_id=$1 ORDER BY position,created_at', [meetingId]);
  let browser;
  let memberContext;
  let responsibleContext;
  await pool.query('UPDATE departments SET agenda_cutoff_days=30 WHERE id=$1', [ids.weekly]);
  await pool.query('UPDATE meetings SET secretary_id=NULL WHERE id=$1', [meetingId]);
  try {
    const memberRejected = await request(`/api/meetings/${meetingId}/agenda`, sessions.member, { method: 'POST', body: { items: ['Punto rechazado tras el corte'] } });
    assert.equal(memberRejected.status, 409); assert.equal(memberRejected.data.error, 'meeting_agenda_closed');

    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const openEditModal = async (page, session) => {
      await page.evaluate(id => { document.querySelectorAll('#openAgenda').forEach(button => button.remove()); const button = document.createElement('button'); button.id = 'openAgenda'; button.dataset.meetingId = id; document.body.append(button); }, meetingId);
      await page.locator('#openAgenda').click();
      await page.waitForFunction(() => document.querySelector('#modal')?.classList.contains('open'));
      await page.locator('#openAgenda').evaluate(button => button.remove());
    };

    memberContext = await browser.newContext({ serviceWorkers: 'block' });
    await memberContext.addCookies([{ name: 'session', value: sessions.member, url: baseUrl, httpOnly: true, secure: false, sameSite: 'Lax' }]);
    const memberPage = await memberContext.newPage(); await memberPage.goto(baseUrl); await openEditModal(memberPage, sessions.member);
    assert.equal(await memberPage.locator('#meetingAgenda').isDisabled(), true);
    assert.match(await memberPage.locator('#meetingAgendaCutoffHelp').innerText(), /plazo.*venció.*campo está cerrado/i);
    assert.equal(await memberPage.locator('#saveMeeting').isDisabled(), true);
    await memberContext.close(); memberContext = null;

    responsibleContext = await browser.newContext({ serviceWorkers: 'block' });
    await responsibleContext.addCookies([{ name: 'session', value: sessions.responsible, url: baseUrl, httpOnly: true, secure: false, sameSite: 'Lax' }]);
    const page = await responsibleContext.newPage(); let agendaPostCount = 0;
    page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname === `/api/meetings/${meetingId}/agenda`) agendaPostCount += 1; });
    await page.goto(baseUrl);
    await openEditModal(page, sessions.responsible);
    assert.equal(await page.locator('#meetingAgenda').isDisabled(), false);
    await page.locator('#meetingLocation').fill('Sala actualizada después del corte');
    await page.locator('#saveMeeting').evaluate(button => button.click());
    await page.waitForFunction(() => !document.querySelector('#modal')?.classList.contains('open') && document.querySelector('#toast')?.textContent === 'Reunión actualizada');
    assert.equal(agendaPostCount, 0, 'la edición de detalles no debe volver a enviar una agenda intacta');

    await openEditModal(page, sessions.responsible);
    await page.locator('#meetingAgenda').fill('Punto nuevo aceptado al responsable');
    await page.locator('#saveMeeting').evaluate(button => button.click());
    await page.waitForFunction(() => !document.querySelector('#modal')?.classList.contains('open') && document.querySelector('#toast')?.textContent === 'Reunión actualizada');
    assert.equal(agendaPostCount, 1);
    const managerAgenda = await request(`/api/meetings/${meetingId}/agenda`, sessions.responsible);
    assert.deepEqual(managerAgenda.data.map(item => item.title), ['Punto nuevo aceptado al responsable']);

    await pool.query('UPDATE meetings SET secretary_id=$1 WHERE id=$2', [ids.member, meetingId]);
    const secretaryMeetings = await request('/api/meetings', sessions.member);
    const secretaryMeeting = secretaryMeetings.data.find(item => item.id === meetingId);
    assert.equal(secretaryMeeting.can_edit_meeting, false); assert.equal(secretaryMeeting.can_edit_agenda, true);
    const secretaryUpdate = await request(`/api/meetings/${meetingId}/agenda`, sessions.member, { method: 'POST', body: { items: ['Punto aceptado al secretario'] } });
    assert.equal(secretaryUpdate.status, 204);
  } finally {
    if (memberContext) await memberContext.close();
    if (responsibleContext) await responsibleContext.close();
    if (browser) await browser.close();
    const client = await pool.connect();
    try { await client.query('BEGIN'); await client.query('DELETE FROM agenda_items WHERE meeting_id=$1', [meetingId]); for (const item of originalAgendaRows.rows) await client.query('INSERT INTO agenda_items (meeting_id,title,position,proposed_by,origin,source_meeting_id,note,document_url) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [meetingId,item.title,item.position,item.proposed_by,item.origin,item.source_meeting_id,item.note,item.document_url]); await client.query('UPDATE meetings SET location=$1,secretary_id=$2 WHERE id=$3', [originalLocation,originalSecretary,meetingId]); await client.query('UPDATE departments SET agenda_cutoff_days=$1 WHERE id=$2', [originalCutoff,ids.weekly]); await client.query('COMMIT'); } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }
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
  assert.match(html, /Equipo de prueba semanal/); assert.match(html, /Versión:<\/b> 2/);
  assert.match(html, /Acta corregida/); assert.match(html, /Acuerdo actualizado/);
  assert.doesNotMatch(html, /SECRETO DE PRUEBA|private_note|audio_url|transcript/i);
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  try { const page = await browser.newPage(); await page.setContent(html, { waitUntil: 'load' }); const pdf = await page.pdf({ format: 'A4', printBackground: true }); assert.ok(pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))); assert.ok(pdf.length > 1000, 'la impresión debe producir un PDF no vacío'); } finally { await browser.close(); }
});
