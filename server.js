import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { Pool } from 'pg';
import nodemailer from 'nodemailer';

dotenv.config();
const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 80);
const appUrl = (process.env.APP_URL || 'https://reuniones.gecoas.es').replace(/\/$/, '');
const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
const adminEmail = (process.env.ADMIN_EMAIL || 'gbailly@alcaste-lasfuentes.com').toLowerCase();
const redirectUri = `${appUrl}/auth/google/callback`;
const sessionSecret = process.env.SESSION_SECRET || clientSecret || 'reuniones-session-change-me';
const pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgres://reuniones:reuniones@localhost:5432/reuniones' });
const departmentColors = new Set(['coral', 'blue', 'gold', 'purple', 'teal', 'indigo', 'green', 'orange', 'rose', 'burgundy']);
const schema = fs.readFileSync(path.join(root, 'schema.sql'), 'utf8');
const cookie = (token, maxAge) => `session=${token}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Lax`;
const parseCookies = request => Object.fromEntries((request.headers.cookie || '').split(';').filter(Boolean).map(value => { const [key, ...rest] = value.trim().split('='); return [key, rest.join('=')]; }));
const signSession = session => { const payload = Buffer.from(JSON.stringify(session)).toString('base64url'); const signature = crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url'); return `${payload}.${signature}`; };
const readSession = token => { try { const [payload, signature] = String(token || '').split('.'); const expected = crypto.createHmac('sha256', sessionSecret).update(payload).digest('base64url'); if (!payload || !signature || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null; const session = JSON.parse(Buffer.from(payload, 'base64url').toString()); return session.expires > Date.now() ? session : null; } catch { return null; } };
const send = (response, status, body, headers = {}) => { response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers }); response.end(body); };
const redirect = (response, location, headers = {}) => { response.writeHead(302, { Location: location, ...headers }); response.end(); };
const readBody = request => new Promise((resolve, reject) => { let body = ''; request.on('data', chunk => { body += chunk; if (body.length > 1_000_000) reject(new Error('Request too large')); }); request.on('end', () => resolve(body ? JSON.parse(body) : {})); request.on('error', reject); });
const readBinary = request => new Promise((resolve, reject) => { const chunks = []; let size = 0; request.on('data', chunk => { size += chunk.length; if (size > 25 * 1024 * 1024) { reject(new Error('Audio demasiado grande')); request.destroy(); return; } chunks.push(chunk); }); request.on('end', () => resolve(Buffer.concat(chunks))); request.on('error', reject); });
const escapeEmailHtml = value => String(value || '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character])).replace(/\n/g, '<br>');
const escapeHtmlAttribute = value => String(value || '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
const sanitizeRichHtml = value => String(value || '').split(/(<[^>]*>)/g).map(token => {
  if (!token.startsWith('<')) return escapeEmailHtml(token);
  const match = token.match(/^<\s*(\/?)\s*([a-z0-9]+)\b([^>]*)>$/i); if (!match) return escapeEmailHtml(token);
  const [, closing, rawTag, attributes] = match; const tag = rawTag.toLowerCase(); const allowed = new Set(['b', 'strong', 'i', 'em', 'u', 'ol', 'ul', 'li', 'p', 'div', 'br', 'a']); if (!allowed.has(tag)) return '';
  if (tag === 'br') return '<br>';
  if (tag === 'a') { if (closing) return '</a>'; const href = attributes.match(/\bhref\s*=\s*(["'])(.*?)\1/i)?.[2] || ''; return /^(https?:\/\/|mailto:)/i.test(href) ? `<a href="${escapeHtmlAttribute(href)}" rel="noopener noreferrer">` : ''; }
  return closing ? `</${tag}>` : `<${tag}>`;
}).join('').replace(/\r?\n/g, '<br>');
const richHtmlToText = value => sanitizeRichHtml(value).replace(/<br\s*\/?\s*>|<\/(?:p|div|li)>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
const audioMimeType = request => { const supplied = String(request.headers['content-type'] || '').split(';')[0]; if (supplied === 'audio/x-m4a') return 'audio/mp4'; if (supplied.startsWith('audio/')) return supplied; const extension = String(request.headers['x-file-name'] || '').split('.').pop().toLowerCase(); return ({ mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', wav: 'audio/wav', webm: 'audio/webm', ogg: 'audio/ogg' })[extension] || null; };
const json = (response, status, body) => send(response, status, JSON.stringify(body), { 'Content-Type': 'application/json' });
const getRequestSession = request => readSession(parseCookies(request).session);
const requireSession = (request, response) => { const session = getRequestSession(request); if (!session) { json(response, 401, { error: 'authentication_required' }); return null; } return session; };
const requireAdmin = (request, response) => { const session = requireSession(request, response); if (session && !session.isAdmin) { json(response, 403, { error: 'admin_required' }); return null; } return session; };
const accessibleDepartmentIds = async session => {
  if (session.isAdmin || session.isLeader) return null;
  const user = await pool.query('SELECT id FROM users WHERE email = $1', [session.email]);
  if (!user.rows[0]) return [];
  return (await pool.query('SELECT department_id AS id FROM department_members WHERE user_id = $1', [user.rows[0].id])).rows.map(row => row.id);
};
const canManageDepartment = async (session, departmentId) => session.isAdmin || (await pool.query('SELECT 1 FROM department_members dm JOIN users u ON u.id = dm.user_id WHERE dm.department_id = $1 AND u.email = $2 AND dm.role = $3', [departmentId, session.email, 'manager'])).rowCount > 0;
const canUsePrivateNotesForTeam = async (session, departmentId) => { if (session.isLeader) return true; return (await pool.query("SELECT 1 FROM department_members dm JOIN users u ON u.id = dm.user_id WHERE dm.department_id = $1 AND u.email = $2 AND dm.role = 'manager'", [departmentId, session.email])).rowCount > 0; };
const canAccessPrivateNote = async (session, note) => { if (session.isLeader) return true; if (note.owner_id !== session.userId) return false; return canUsePrivateNotesForTeam(session, note.department_id); };
const auditPrivateNote = (noteId, actorId, action, detail = '') => pool.query('INSERT INTO private_note_audit (note_id, actor_id, action, detail) VALUES ($1, $2, $3, $4)', [noteId, actorId || null, action, detail]);
const sendPrivateNoteNotice = async (departmentId, link, message = 'Hay actividad nueva en una nota privada') => {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = process.env; if (!SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASSWORD || !SMTP_FROM) return;
  try { const recipients = await pool.query('SELECT DISTINCT u.email FROM leadership_members lm JOIN users u ON u.id = lm.user_id'); if (!recipients.rowCount) return; const team = await pool.query('SELECT name FROM departments WHERE id = $1', [departmentId]); const transporter = nodemailer.createTransport({ host: SMTP_HOST, port: Number(SMTP_PORT), secure: Number(SMTP_PORT) === 465, auth: { user: SMTP_USER, pass: SMTP_PASSWORD } }); await transporter.sendMail({ from: SMTP_FROM, bcc: recipients.rows.map(row => row.email), subject: 'Aviso de nota privada · Reuniones', text: `${message} en el equipo ${team.rows[0]?.name || ''}. Inicia sesión para verla: ${appUrl}${link}`, html: `<p>${escapeEmailHtml(message)} en el equipo <strong>${escapeEmailHtml(team.rows[0]?.name || '')}</strong>.</p><p><a href="${escapeHtmlAttribute(`${appUrl}${link}`)}">Iniciar sesión para ver la nota</a></p>` }); } catch (error) { console.error('No se pudo enviar aviso de nota privada', error); }
};
const sendPrivateNoteOwnerNotice = async (ownerId, departmentId, link) => {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = process.env; if (!SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASSWORD || !SMTP_FROM) return;
  try { const owner = await pool.query('SELECT email FROM users WHERE id = $1', [ownerId]); const team = await pool.query('SELECT name FROM departments WHERE id = $1', [departmentId]); if (!owner.rows[0]) return; const transporter = nodemailer.createTransport({ host: SMTP_HOST, port: Number(SMTP_PORT), secure: Number(SMTP_PORT) === 465, auth: { user: SMTP_USER, pass: SMTP_PASSWORD } }); await transporter.sendMail({ from: SMTP_FROM, to: owner.rows[0].email, subject: 'Respuesta a una nota privada · Reuniones', text: `Hay una nueva respuesta en una nota privada del equipo ${team.rows[0]?.name || ''}. Inicia sesión para verla: ${appUrl}${link}` }); } catch (error) { console.error('No se pudo enviar aviso de respuesta privada', error); }
};
const structureTranscript = async (transcript, agendaItems) => {
  if (!process.env.GROQ_API_KEY) return { draftError: 'groq_not_configured' };
  const safeTranscript = transcript.slice(0, 30000); const prompt = `Devuelve únicamente JSON válido con: summary (máximo cinco líneas), agreements (lista numerada), pending (lista numerada), tasks (lista de objetos {title, assignee, dueDate YYYY-MM-DD o vacío}).

Separa estrictamente los conceptos:
- agreements: decisiones, normas, criterios o pautas que el equipo acuerda seguir. No incluyas acciones individuales ni temas pendientes.
- tasks: acciones concretas que debe realizar una persona o grupo. Solo incluye una tarea si se menciona una acción a realizar; asigna responsable solo si se indica.
- pending: únicamente puntos del orden del día que no se trataron o quedaron aplazados por falta de tiempo. No repitas acuerdos ni tareas. Si no hay evidencias, usa una lista vacía.

No inventes información. No incluyas content porque los puntos tratados ya están en el acta. Usa español y sé conciso.

Orden del día:
${agendaItems.map((item, index) => `${index + 1}. ${item}`).join('\n') || 'No disponible'}

Transcripción:
${safeTranscript}`;
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.GROQ_API_KEY}` }, body: JSON.stringify({ model: 'openai/gpt-oss-20b', max_tokens: 4096, reasoning_effort: 'low', response_format: { type: 'json_object' }, messages: [{ role: 'system', content: 'Devuelve únicamente un objeto JSON válido.' }, { role: 'user', content: prompt }] }) });
  if (!response.ok) { console.error(`Groq no pudo estructurar el acta: ${response.status} ${(await response.text()).slice(0, 500)}`); return { draftError: 'groq_generation_failed' }; }
  try { const draft = JSON.parse((await response.json()).choices?.[0]?.message?.content); const items = Array.isArray(draft.agreements) ? draft.agreements : String(draft.agreements || '').split(/\r?\n/).filter(Boolean); draft.agreements = items.map(item => String(item).replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean).map((item, index) => `${index + 1}. ${item}`).join('\n'); return draft; } catch (error) { console.error('Groq devolvió un JSON inválido', error); return { draftError: 'groq_generation_failed' }; }
};
const madridPart = (part, options) => new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Madrid', ...options }).formatToParts(new Date()).find(item => item.type === part)?.value;
const sendTaskReminders = async () => {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = process.env; if (!SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASSWORD || !SMTP_FROM) return;
  if (Number(madridPart('hour', { hour: 'numeric', hourCycle: 'h23' })) !== 8) return;
  const weekday = madridPart('weekday', { weekday: 'short' }); const settings = await pool.query(`SELECT d.id AS department_id, COALESCE(rs.frequency, 'weekly') AS frequency, rs.last_sent_at, d.name AS department_name FROM departments d LEFT JOIN reminder_settings rs ON rs.department_id = d.id WHERE COALESCE(rs.frequency, 'weekly') <> 'disabled'`); const transporter = nodemailer.createTransport({ host: SMTP_HOST, port: Number(SMTP_PORT), secure: Number(SMTP_PORT) === 465, auth: { user: SMTP_USER, pass: SMTP_PASSWORD } });
  for (const setting of settings.rows) {
    const allowedDay = setting.frequency === 'weekly' ? weekday === 'Mon' : weekday === 'Mon' || weekday === 'Thu'; if (!allowedDay || (setting.last_sent_at && Date.now() - new Date(setting.last_sent_at).getTime() < 20 * 60 * 60 * 1000)) continue;
    const members = await pool.query('SELECT u.id, u.name, u.email FROM department_members dm JOIN users u ON u.id = dm.user_id WHERE dm.department_id = $1', [setting.department_id]);
    for (const member of members.rows) {
      const tasks = await pool.query(`SELECT title, due_date, status FROM tasks WHERE department_id = $1 AND assigned_to = $2 AND status <> 'done' ORDER BY due_date NULLS LAST, created_at`, [setting.department_id, member.id]); if (!tasks.rowCount) continue;
      const list = tasks.rows.map(task => `<li><strong>${escapeEmailHtml(task.title)}</strong>${task.due_date ? ` · vence ${new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: 'Europe/Madrid' }).format(new Date(task.due_date))}` : ''}</li>`).join(''); await transporter.sendMail({ from: SMTP_FROM, to: member.email, subject: `Tareas pendientes · Equipo de ${setting.department_name}`, text: `Hola ${member.name},\n\nTienes ${tasks.rowCount} tareas pendientes en el equipo de ${setting.department_name}.`, html: `<div style="font-family:Arial,sans-serif;color:#25282c"><h2>Tareas pendientes</h2><p>Hola ${escapeEmailHtml(member.name)}, tienes estas tareas pendientes del equipo <strong>${escapeEmailHtml(setting.department_name)}</strong>:</p><ul>${list}</ul></div>` });
    }
    await pool.query(`INSERT INTO reminder_settings (department_id, frequency, last_sent_at) VALUES ($1, $2, now()) ON CONFLICT (department_id) DO UPDATE SET last_sent_at = now()`, [setting.department_id, setting.frequency]); console.log(`Recordatorios enviados para ${setting.department_name}`);
  }
};

async function callback(request, response) {
  const query = new URL(request.url, appUrl).searchParams;
  if (query.get('error')) return redirect(response, '/?error=google_denied');
  if (!clientId || !clientSecret) return send(response, 500, 'Google OAuth no está configurado en el servidor.');
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code: query.get('code'), client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }) });
  if (!tokenResponse.ok) return send(response, 502, 'No se pudo validar el acceso con Google.');
  const tokens = await tokenResponse.json();
  const profileResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tokens.access_token}` } });
  if (!profileResponse.ok) return send(response, 502, 'No se pudo obtener el perfil de Google.');
  const profile = await profileResponse.json();
  const email = String(profile.email || '').toLowerCase();
  if (!email.endsWith('@alcaste-lasfuentes.com')) return redirect(response, '/?error=domain_not_allowed');
  const userResult = await pool.query(`INSERT INTO users (email, name, picture, role) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, picture = EXCLUDED.picture, role = CASE WHEN EXCLUDED.role = 'admin' THEN 'admin' ELSE users.role END, updated_at = now() RETURNING id, role`, [email, profile.name || email, profile.picture || null, email === adminEmail ? 'admin' : 'member']);
  const managerResult = await pool.query(`SELECT EXISTS (SELECT 1 FROM department_members dm JOIN users u ON u.id = dm.user_id WHERE u.email = $1 AND dm.role = 'manager') AS is_manager`, [email]); const leaderResult = await pool.query('SELECT EXISTS (SELECT 1 FROM leadership_members WHERE user_id = $1) AS is_leader', [userResult.rows[0].id]);
  const session = { email, userId: userResult.rows[0].id, name: profile.name, picture: profile.picture, isAdmin: userResult.rows[0].role === 'admin', isManager: managerResult.rows[0].is_manager, isLeader: leaderResult.rows[0].is_leader, expires: Date.now() + 8 * 60 * 60 * 1000 };
  redirect(response, '/', { 'Set-Cookie': cookie(signSession(session), 8 * 60 * 60) });
}

const server = http.createServer(async (request, response) => {
  try {
    if (request.url === '/auth/google') {
      if (!clientId) return send(response, 500, 'Falta GOOGLE_CLIENT_ID en el servidor.');
      const params = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile', access_type: 'online', prompt: 'select_account' });
      return redirect(response, `https://accounts.google.com/o/oauth2/v2/auth?${params}`);
    }
    if (request.url?.startsWith('/auth/google/callback')) return await callback(request, response);
    if (request.url === '/auth/logout') return redirect(response, '/', { 'Set-Cookie': cookie('', 0) });
    if (request.url === '/api/session') {
      const session = readSession(parseCookies(request).session);
      if (!session) return send(response, 401, JSON.stringify({ authenticated: false }), { 'Content-Type': 'application/json' });
      return send(response, 200, JSON.stringify({ authenticated: true, ...session }), { 'Content-Type': 'application/json' });
    }
    if (request.url === '/api/settings' && request.method === 'GET') {
      if (!requireSession(request, response)) return;
      return json(response, 200, (await pool.query('SELECT name, logo_url, email_from_name, email_from_address FROM school_settings WHERE id = TRUE')).rows[0]);
    }
    if (request.url === '/api/settings' && request.method === 'PATCH') {
      const session = requireAdmin(request, response); if (!session) return;
      const body = await readBody(request); if (body.logoUrl && (!/^data:image\/(png|jpeg|webp);base64,/.test(body.logoUrl) || Buffer.byteLength(body.logoUrl, 'utf8') > 700 * 1024)) return json(response, 400, { error: 'invalid_logo' }); const result = await pool.query('UPDATE school_settings SET name = COALESCE($1, name), logo_url = CASE WHEN $2::text IS NULL THEN logo_url ELSE NULLIF($2::text, \'\') END, email_from_name = COALESCE($3, email_from_name), email_from_address = COALESCE($4, email_from_address), updated_at = now() WHERE id = TRUE RETURNING name, logo_url, email_from_name, email_from_address', [body.name || null, body.logoUrl ?? null, body.emailFromName || null, body.emailFromAddress || null]);
      return json(response, 200, result.rows[0]);
    }
    if (request.url === '/api/leadership' && request.method === 'GET') {
      const session = requireAdmin(request, response); if (!session) return;
      return json(response, 200, (await pool.query('SELECT u.id, u.name, u.email, u.picture FROM leadership_members lm JOIN users u ON u.id = lm.user_id ORDER BY u.name')).rows);
    }
    if (request.url === '/api/leadership' && request.method === 'PUT') {
      const session = requireAdmin(request, response); if (!session) return;
      const body = await readBody(request); const ids = Array.isArray(body.userIds) ? body.userIds : []; await pool.query('DELETE FROM leadership_members'); await Promise.all(ids.map(id => pool.query('INSERT INTO leadership_members (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [id]))); return json(response, 204, null);
    }
    if (request.url === '/api/objectives' && request.method === 'GET') {
      const session = requireSession(request, response); if (!session) return;
      const ids = await accessibleDepartmentIds(session); const managerIds = session.isAdmin || session.isLeader ? null : (await pool.query(`SELECT dm.department_id AS id FROM department_members dm JOIN users u ON u.id = dm.user_id WHERE u.email = $1 AND dm.role = 'manager'`, [session.email])).rows.map(row => row.id); const result = await pool.query(`SELECT d.id AS department_id, d.name AS department_name, d.color, o.school_year, o.content, o.updated_at, $${ids ? '2' : '1'}::boolean AS can_edit FROM departments d LEFT JOIN department_objectives o ON o.department_id = d.id ${ids ? 'WHERE d.id = ANY($1::uuid[])' : ''} ORDER BY d.name`, ids ? [ids, Boolean(session.isAdmin || (managerIds && managerIds.length))] : [Boolean(session.isAdmin)]);
      const rows = result.rows.map(row => ({ ...row, can_edit: session.isAdmin || (managerIds || []).includes(row.department_id) })); return json(response, 200, rows);
    }
    if (request.url?.match(/^\/api\/objectives\/[^/]+$/) && request.method === 'PUT') {
      const session = requireSession(request, response); if (!session) return;
      const departmentId = request.url.split('/')[3]; if (!await canManageDepartment(session, departmentId)) return json(response, 403, { error: 'area_manager_required' }); const body = await readBody(request); const result = await pool.query('INSERT INTO department_objectives (department_id, school_year, content, updated_by) VALUES ($1, $2, $3, $4) ON CONFLICT (department_id) DO UPDATE SET school_year = EXCLUDED.school_year, content = EXCLUDED.content, updated_by = EXCLUDED.updated_by, updated_at = now() RETURNING *', [departmentId, body.schoolYear, body.content || '', session.userId]); return json(response, 200, result.rows[0]);
    }
    if (request.url?.match(/^\/api\/objectives\/[^/]+$/) && request.method === 'DELETE') {
      const session = requireSession(request, response); if (!session) return;
      const departmentId = request.url.split('/')[3]; if (!await canManageDepartment(session, departmentId)) return json(response, 403, { error: 'area_manager_required' }); await pool.query('DELETE FROM department_objectives WHERE department_id = $1', [departmentId]); return json(response, 204, null);
    }
    if (request.url?.match(/^\/api\/reminders\/[^/]+$/) && request.method === 'GET') {
      const session = requireSession(request, response); if (!session) return;
      const departmentId = request.url.split('/')[3]; if (!await canManageDepartment(session, departmentId)) return json(response, 403, { error: 'department_manager_required' });
      const result = await pool.query('SELECT frequency FROM reminder_settings WHERE department_id = $1', [departmentId]); return json(response, 200, result.rows[0] || { frequency: 'weekly' });
    }
    if (request.url?.match(/^\/api\/reminders\/[^/]+$/) && request.method === 'PATCH') {
      const session = requireSession(request, response); if (!session) return;
      const departmentId = request.url.split('/')[3]; if (!await canManageDepartment(session, departmentId)) return json(response, 403, { error: 'department_manager_required' }); const body = await readBody(request); const user = await pool.query('SELECT id FROM users WHERE email = $1', [session.email]); const result = await pool.query('INSERT INTO reminder_settings (department_id, frequency, updated_by) VALUES ($1, $2, $3) ON CONFLICT (department_id) DO UPDATE SET frequency = EXCLUDED.frequency, updated_by = EXCLUDED.updated_by, last_sent_at = NULL, updated_at = now() RETURNING frequency', [departmentId, body.frequency, user.rows[0]?.id || null]); return json(response, 200, result.rows[0]);
    }
    if (request.url?.match(/^\/api\/teams\/[^/]+$/) && request.method === 'GET') {
      const session = requireSession(request, response); if (!session) return;
      const teamId = request.url.split('/')[3]; const team = await pool.query(`SELECT d.id, d.name, d.color, d.team_type, d.purpose, d.cadence, d.usual_schedule, d.usual_location, d.objectives_visibility, d.documents_visibility, d.minutes_visibility, d.members_can_add_documents, d.head_user_id, head.name AS head_name FROM departments d LEFT JOIN users head ON head.id = d.head_user_id WHERE d.id = $1`, [teamId]); if (!team.rows[0]) return json(response, 404, { error: 'team_not_found' });
      const membership = await pool.query(`SELECT dm.role FROM department_members dm JOIN users u ON u.id = dm.user_id WHERE dm.department_id = $1 AND u.email = $2`, [teamId, session.email]); const members = await pool.query(`SELECT u.id, u.name, dm.role, (u.id = $2 OR dm.role = 'manager') AS is_responsible FROM department_members dm JOIN users u ON u.id = dm.user_id WHERE dm.department_id = $1 ORDER BY is_responsible DESC, u.name`, [teamId, team.rows[0].head_user_id]); const canViewInternal = Boolean(session.isAdmin || session.isLeader || membership.rowCount); const canManage = Boolean(session.isAdmin || session.isLeader || membership.rows[0]?.role === 'manager'); const canCreate = Boolean(session.isAdmin || membership.rows[0]?.role === 'manager'); const canUsePrivateNotes = Boolean(session.isLeader || membership.rows[0]?.role === 'manager'); const history = canViewInternal ? await pool.query('SELECT th.action, th.detail, th.created_at, u.name AS actor_name FROM team_history th LEFT JOIN users u ON u.id = th.actor_id WHERE th.department_id = $1 ORDER BY th.created_at DESC LIMIT 8', [teamId]) : { rows: [] }; const privateNotes = canUsePrivateNotes ? await pool.query(`SELECT COUNT(*)::int AS count FROM private_notes WHERE department_id = $1 AND status = 'unread' ${session.isLeader ? '' : 'AND owner_id = $2'}`, session.isLeader ? [teamId] : [teamId, session.userId]) : { rows: [] };
      const objectives = team.rows[0].objectives_visibility === 'public' || canViewInternal ? await pool.query('SELECT school_year, content FROM department_objectives WHERE department_id = $1', [teamId]) : { rows: [] };
      const canAddDocuments = Boolean(session.isAdmin || session.isLeader || membership.rows[0]?.role === 'manager' || membership.rowCount && team.rows[0].members_can_add_documents);
      return json(response, 200, { ...team.rows[0], responsible_name: team.rows[0].head_name || members.rows.find(member => member.role === 'manager')?.name || null, members: members.rows.map(member => ({ id: member.id, name: member.name, isResponsible: member.is_responsible })), member_count: members.rowCount, objectives: objectives.rows[0] || null, history: history.rows, ...(canUsePrivateNotes ? { canUsePrivateNotes: true, privateUnreadCount: privateNotes.rows[0]?.count || 0 } : {}), canCreatePrivateNote: membership.rows[0]?.role === 'manager', canViewInternal, canManage, canCreate, canAddDocuments, isPublicOnly: !canViewInternal });
    }
    if (request.url?.match(/^\/api\/teams\/[^/]+\/documents$/) && request.method === 'GET') {
      const session = requireSession(request, response); if (!session) return; const teamId = request.url.split('/')[3]; const membership = await pool.query(`SELECT dm.role FROM department_members dm JOIN users u ON u.id = dm.user_id WHERE dm.department_id = $1 AND u.email = $2`, [teamId, session.email]); const canViewInternal = Boolean(session.isAdmin || session.isLeader || membership.rowCount); const result = await pool.query(`SELECT td.id, td.title, td.url, td.description, td.visibility, td.pinned, td.created_at, td.updated_at, u.name AS author_name, (td.created_by = $2 OR $3 OR $4) AS can_edit FROM team_documents td JOIN departments d ON d.id = td.department_id LEFT JOIN users u ON u.id = td.created_by WHERE td.department_id = $1 AND ((td.visibility = 'public' AND d.documents_visibility = 'public') OR $5) ORDER BY td.pinned DESC, td.created_at DESC`, [teamId, session.userId, Boolean(session.isAdmin || session.isLeader), membership.rows[0]?.role === 'manager', canViewInternal]); return json(response, 200, result.rows);
    }
    if (request.url?.match(/^\/api\/teams\/[^/]+\/documents$/) && request.method === 'POST') {
      const session = requireSession(request, response); if (!session) return; const teamId = request.url.split('/')[3]; const membership = await pool.query(`SELECT dm.role FROM department_members dm JOIN users u ON u.id = dm.user_id WHERE dm.department_id = $1 AND u.email = $2`, [teamId, session.email]); if (!session.isAdmin && !session.isLeader && !membership.rowCount) return json(response, 403, { error: 'team_member_required' }); const body = await readBody(request); if (!body.title?.trim() || !/^https?:\/\//i.test(body.url || '')) return json(response, 400, { error: 'document_title_and_valid_url_required' }); const team = await pool.query('SELECT documents_visibility, members_can_add_documents FROM departments WHERE id = $1', [teamId]); if (!team.rows[0]) return json(response, 404, { error: 'team_not_found' }); if (!session.isAdmin && !session.isLeader && membership.rows[0]?.role !== 'manager' && !team.rows[0].members_can_add_documents) return json(response, 403, { error: 'team_document_add_forbidden' }); if (body.visibility === 'public' && team.rows[0].documents_visibility !== 'public') return json(response, 400, { error: 'team_document_visibility_restricted' }); const result = await pool.query('INSERT INTO team_documents (department_id, title, url, description, visibility, pinned, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *', [teamId, body.title.trim(), body.url, body.description || '', body.visibility === 'public' ? 'public' : 'team', Boolean(body.pinned), session.userId]); await pool.query('INSERT INTO team_history (department_id, actor_id, action, detail) VALUES ($1, $2, $3, $4)', [teamId, session.userId, 'document_added', body.title.trim()]); return json(response, 201, result.rows[0]);
    }
    if (request.url?.match(/^\/api\/teams\/[^/]+\/documents\/[^/]+$/) && ['PATCH', 'DELETE'].includes(request.method)) {
      const session = requireSession(request, response); if (!session) return; const parts = request.url.split('/'); const teamId = parts[3]; const id = parts[5]; const current = await pool.query('SELECT created_by, title FROM team_documents WHERE id = $1 AND department_id = $2', [id, teamId]); if (!current.rows[0]) return json(response, 404, { error: 'document_not_found' }); const membership = await pool.query(`SELECT dm.role FROM department_members dm JOIN users u ON u.id = dm.user_id WHERE dm.department_id = $1 AND u.email = $2`, [teamId, session.email]); const canEdit = Boolean(session.isAdmin || session.isLeader || current.rows[0].created_by === session.userId || membership.rows[0]?.role === 'manager'); if (!canEdit) return json(response, 403, { error: 'team_document_edit_forbidden' });
      if (request.method === 'DELETE') { await pool.query('DELETE FROM team_documents WHERE id = $1', [id]); await pool.query('INSERT INTO team_history (department_id, actor_id, action, detail) VALUES ($1, $2, $3, $4)', [teamId, session.userId, 'document_removed', current.rows[0].title]); return json(response, 204, null); }
      const body = await readBody(request); if (body.url && !/^https?:\/\//i.test(body.url)) return json(response, 400, { error: 'document_url_invalid' }); const team = await pool.query('SELECT documents_visibility FROM departments WHERE id = $1', [teamId]); if (body.visibility === 'public' && team.rows[0]?.documents_visibility !== 'public') return json(response, 400, { error: 'team_document_visibility_restricted' }); const result = await pool.query('UPDATE team_documents SET title = COALESCE($1, title), url = COALESCE($2, url), description = COALESCE($3, description), visibility = COALESCE($4, visibility), pinned = COALESCE($5, pinned), updated_at = now() WHERE id = $6 RETURNING *', [body.title || null, body.url || null, body.description ?? null, body.visibility === 'public' || body.visibility === 'team' ? body.visibility : null, typeof body.pinned === 'boolean' ? body.pinned : null, id]); await pool.query('INSERT INTO team_history (department_id, actor_id, action, detail) VALUES ($1, $2, $3, $4)', [teamId, session.userId, 'document_updated', result.rows[0].title]); return json(response, 200, result.rows[0]);
    }
    if (request.url === '/api/private-notes/unread-count' && request.method === 'GET') {
      const session = requireSession(request, response); if (!session) return; if (!session.isLeader) return json(response, 403, { error: 'leadership_required' }); const result = await pool.query("SELECT COUNT(*)::int AS count FROM private_notes WHERE status = 'unread'"); return json(response, 200, result.rows[0]);
    }
    if (request.url === '/api/direction/private-notes' && request.method === 'GET') {
      const session = requireSession(request, response); if (!session) return; if (!session.isLeader) return json(response, 403, { error: 'leadership_required' }); const result = await pool.query(`SELECT pn.id, pn.department_id, pn.subject, pn.kind, pn.status, pn.created_at, pn.updated_at, d.name AS team_name, owner.name AS responsible_name, (SELECT COUNT(*)::int FROM private_note_messages msg WHERE msg.note_id = pn.id) AS message_count FROM private_notes pn JOIN departments d ON d.id = pn.department_id JOIN users owner ON owner.id = pn.owner_id WHERE pn.status <> 'withdrawn' ORDER BY CASE WHEN pn.kind = 'urgent' THEN 0 ELSE 1 END, CASE WHEN pn.status = 'unread' THEN 0 ELSE 1 END, pn.created_at ASC`); return json(response, 200, result.rows);
    }
    if (request.url?.match(/^\/api\/teams\/[^/]+\/private-notes$/) && request.method === 'GET') {
      const session = requireSession(request, response); if (!session) return; const teamId = request.url.split('/')[3]; if (!await canUsePrivateNotesForTeam(session, teamId)) return json(response, 403, { error: 'private_notes_forbidden' }); const scope = session.isLeader ? '' : 'AND pn.owner_id = $2'; const params = session.isLeader ? [teamId] : [teamId, session.userId]; const result = await pool.query(`SELECT pn.id, pn.subject, pn.kind, pn.status, pn.created_at, pn.updated_at, pn.linked_meeting_id, pn.linked_minute_id, (SELECT COUNT(*)::int FROM private_note_messages msg WHERE msg.note_id = pn.id) AS message_count, (SELECT MIN(read_at) FROM private_note_reads nr WHERE nr.note_id = pn.id) AS first_read_at FROM private_notes pn WHERE pn.department_id = $1 AND pn.status <> 'withdrawn' ${scope} ORDER BY CASE WHEN pn.kind = 'urgent' THEN 0 ELSE 1 END, CASE WHEN pn.status = 'unread' THEN 0 ELSE 1 END, pn.created_at DESC`, params); return json(response, 200, result.rows);
    }
    if (request.url?.match(/^\/api\/teams\/[^/]+\/private-notes$/) && request.method === 'POST') {
      const session = requireSession(request, response); if (!session) return; const teamId = request.url.split('/')[3]; const membership = await pool.query("SELECT dm.role FROM department_members dm JOIN users u ON u.id = dm.user_id WHERE dm.department_id = $1 AND u.email = $2", [teamId, session.email]); if (membership.rows[0]?.role !== 'manager') return json(response, 403, { error: 'team_responsible_required' }); const body = await readBody(request); const subject = String(body.subject || '').trim(); const message = String(body.message || '').trim(); if (!subject || !message) return json(response, 400, { error: 'note_subject_and_message_required' }); if (!['information', 'needs_response', 'urgent'].includes(body.kind)) return json(response, 400, { error: 'note_kind_invalid' });
      if (body.meetingId) { const linked = await pool.query('SELECT 1 FROM meetings WHERE id = $1 AND department_id = $2', [body.meetingId, teamId]); if (!linked.rowCount) return json(response, 400, { error: 'note_link_must_belong_to_team' }); }
      if (body.minuteId) { const linked = await pool.query('SELECT 1 FROM minutes mi JOIN meetings m ON m.id = mi.meeting_id WHERE mi.id = $1 AND m.department_id = $2', [body.minuteId, teamId]); if (!linked.rowCount) return json(response, 400, { error: 'note_link_must_belong_to_team' }); }
      const client = await pool.connect(); let note;
      try { await client.query('BEGIN'); note = (await client.query('INSERT INTO private_notes (department_id, owner_id, created_by, subject, kind, linked_meeting_id, linked_minute_id) VALUES ($1, $2, $2, $3, $4, $5, $6) RETURNING *', [teamId, session.userId, subject, body.kind, body.meetingId || null, body.minuteId || null])).rows[0]; await client.query('INSERT INTO private_note_messages (note_id, author_id, body) VALUES ($1, $2, $3)', [note.id, session.userId, sanitizeRichHtml(message)]); await client.query('INSERT INTO private_note_audit (note_id, actor_id, action, detail) VALUES ($1, $2, $3, $4)', [note.id, session.userId, 'created', body.kind]); await client.query('COMMIT'); } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
      sendPrivateNoteNotice(teamId, `/equipos/${teamId}/notas?nota=${note.id}`, 'Hay una nueva nota privada'); return json(response, 201, note);
    }
    if (request.url?.match(/^\/api\/private-notes\/[^/]+$/) && request.method === 'GET') {
      const session = requireSession(request, response); if (!session) return; const noteId = request.url.split('/')[3]; const note = await pool.query(`SELECT pn.*, d.name AS team_name, owner.name AS responsible_name FROM private_notes pn JOIN departments d ON d.id = pn.department_id JOIN users owner ON owner.id = pn.owner_id WHERE pn.id = $1`, [noteId]); if (!note.rows[0] || !await canAccessPrivateNote(session, note.rows[0])) return json(response, 403, { error: 'private_note_forbidden' });
      const displayedNote = { ...note.rows[0] };
      if (session.isLeader) { const receipt = await pool.query('INSERT INTO private_note_reads (note_id, user_id) VALUES ($1, $2) ON CONFLICT (note_id, user_id) DO NOTHING RETURNING note_id', [noteId, session.userId]); const wasUnread = displayedNote.status === 'unread'; if (wasUnread) { await pool.query("UPDATE private_notes SET status = 'read', updated_at = now() WHERE id = $1", [noteId]); displayedNote.status = 'read'; await auditPrivateNote(noteId, session.userId, receipt.rowCount ? 'read' : 'read_again'); } }
      const [messages, reads] = await Promise.all([pool.query('SELECT msg.id, msg.body, msg.created_at, msg.edited_at, u.name AS author_name, (msg.author_id = $2) AS is_mine FROM private_note_messages msg JOIN users u ON u.id = msg.author_id WHERE msg.note_id = $1 ORDER BY msg.created_at', [noteId, session.userId]), pool.query('SELECT u.name, nr.read_at FROM private_note_reads nr JOIN users u ON u.id = nr.user_id WHERE nr.note_id = $1 ORDER BY nr.read_at', [noteId])]); return json(response, 200, { ...displayedNote, messages: messages.rows, reads: reads.rows });
    }
    if (request.url?.match(/^\/api\/private-notes\/[^/]+\/messages$/) && request.method === 'POST') {
      const session = requireSession(request, response); if (!session) return; const noteId = request.url.split('/')[3]; const note = await pool.query('SELECT * FROM private_notes WHERE id = $1', [noteId]); if (!note.rows[0] || !await canAccessPrivateNote(session, note.rows[0])) return json(response, 403, { error: 'private_note_forbidden' }); if (['closed', 'withdrawn'].includes(note.rows[0].status)) return json(response, 409, { error: 'private_note_closed' }); const body = await readBody(request); const message = String(body.message || '').trim(); if (!message) return json(response, 400, { error: 'message_required' }); const saved = await pool.query('INSERT INTO private_note_messages (note_id, author_id, body) VALUES ($1, $2, $3) RETURNING *', [noteId, session.userId, sanitizeRichHtml(message)]); const nextStatus = session.isLeader ? 'responded' : 'unread'; await pool.query('UPDATE private_notes SET status = $1, updated_at = now() WHERE id = $2', [nextStatus, noteId]); await auditPrivateNote(noteId, session.userId, 'replied');
      if (session.isLeader) await sendPrivateNoteOwnerNotice(note.rows[0].owner_id, note.rows[0].department_id, `/equipos/${note.rows[0].department_id}/notas?nota=${noteId}`); else sendPrivateNoteNotice(note.rows[0].department_id, `/direccion/notas?nota=${noteId}`, 'Hay una respuesta en una nota privada'); return json(response, 201, saved.rows[0]);
    }
    if (request.url?.match(/^\/api\/private-notes\/[^/]+$/) && request.method === 'PATCH') {
      const session = requireSession(request, response); if (!session) return; const noteId = request.url.split('/')[3]; const note = await pool.query('SELECT * FROM private_notes WHERE id = $1', [noteId]); if (!note.rows[0] || !await canAccessPrivateNote(session, note.rows[0])) return json(response, 403, { error: 'private_note_forbidden' }); const body = await readBody(request);
      if (body.action === 'edit') { if (note.rows[0].owner_id !== session.userId || note.rows[0].status !== 'unread') return json(response, 409, { error: 'private_note_already_read' }); const reads = await pool.query('SELECT 1 FROM private_note_reads WHERE note_id = $1 LIMIT 1', [noteId]); if (reads.rowCount) return json(response, 409, { error: 'private_note_already_read' }); const message = String(body.message || '').trim(); if (!message) return json(response, 400, { error: 'message_required' }); await pool.query('UPDATE private_note_messages SET body = $1, edited_at = now() WHERE id = (SELECT id FROM private_note_messages WHERE note_id = $2 ORDER BY created_at LIMIT 1)', [sanitizeRichHtml(message), noteId]); await auditPrivateNote(noteId, session.userId, 'edited'); return json(response, 204, null); }
      if (body.action === 'close') { await pool.query("UPDATE private_notes SET status = 'closed', closed_at = now(), closed_by = $1, updated_at = now() WHERE id = $2", [session.userId, noteId]); await auditPrivateNote(noteId, session.userId, 'closed'); return json(response, 204, null); }
      if (body.action === 'reopen') { const reads = await pool.query('SELECT 1 FROM private_note_reads WHERE note_id = $1 LIMIT 1', [noteId]); await pool.query('UPDATE private_notes SET status = $1, closed_at = NULL, closed_by = NULL, updated_at = now() WHERE id = $2', [reads.rowCount ? 'read' : 'unread', noteId]); await auditPrivateNote(noteId, session.userId, 'reopened', String(body.reason || '').slice(0, 300)); return json(response, 204, null); }
      return json(response, 400, { error: 'private_note_action_invalid' });
    }
    if (request.url?.match(/^\/api\/private-notes\/[^/]+$/) && request.method === 'DELETE') {
      const session = requireSession(request, response); if (!session) return; const noteId = request.url.split('/')[3]; const note = await pool.query('SELECT * FROM private_notes WHERE id = $1', [noteId]); if (!note.rows[0] || note.rows[0].owner_id !== session.userId || !await canAccessPrivateNote(session, note.rows[0])) return json(response, 403, { error: 'private_note_forbidden' }); const reads = await pool.query('SELECT 1 FROM private_note_reads WHERE note_id = $1 LIMIT 1', [noteId]); if (reads.rowCount || note.rows[0].status !== 'unread') return json(response, 409, { error: 'private_note_already_read' }); await pool.query("UPDATE private_notes SET status = 'withdrawn', updated_at = now() WHERE id = $1", [noteId]); await auditPrivateNote(noteId, session.userId, 'withdrawn'); return json(response, 204, null);
    }
    if (request.url === '/api/departments' && request.method === 'GET') {
      const session = requireSession(request, response); if (!session) return;
      const ids = await accessibleDepartmentIds(session); const result = await pool.query(`SELECT d.id, d.name, d.color, d.head_user_id, d.team_type, d.purpose, d.cadence, d.usual_schedule, d.usual_location, d.objectives_visibility, d.documents_visibility, d.minutes_visibility, d.members_can_add_documents, u.name AS head_name, COUNT(dm.user_id)::int AS member_count FROM departments d LEFT JOIN users u ON u.id = d.head_user_id LEFT JOIN department_members dm ON dm.department_id = d.id ${ids ? 'WHERE d.id = ANY($1::uuid[])' : ''} GROUP BY d.id, u.name ORDER BY d.name`, ids ? [ids] : []);
      return json(response, 200, result.rows);
    }
    if (request.url === '/api/my-departments' && request.method === 'GET') {
      const session = requireSession(request, response); if (!session) return;
      const result = await pool.query(`SELECT d.id, d.name, d.color, dm.role FROM department_members dm JOIN users u ON u.id = dm.user_id JOIN departments d ON d.id = dm.department_id WHERE u.email = $1 ORDER BY d.name`, [session.email]);
      return json(response, 200, result.rows);
    }
    if (request.url === '/api/departments' && request.method === 'POST') {
      const session = requireAdmin(request, response); if (!session) return;
      const body = await readBody(request); if (!body.headUserId) return json(response, 400, { error: 'team_responsible_required' }); const client = await pool.connect();
      try { await client.query('BEGIN'); const result = await client.query('INSERT INTO departments (name, color, head_user_id, team_type, purpose, cadence, usual_schedule, usual_location, objectives_visibility, documents_visibility, minutes_visibility, members_can_add_documents) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *', [body.name, departmentColors.has(body.color) ? body.color : 'coral', body.headUserId, body.teamType || 'area', body.purpose || '', body.cadence || 'monthly', body.usualSchedule || '', body.usualLocation || '', body.objectivesVisibility === 'team' ? 'team' : 'public', body.documentsVisibility === 'public' ? 'public' : 'team', body.minutesVisibility === 'public' ? 'public' : 'team', body.membersCanAddDocuments !== false]); await client.query('INSERT INTO department_members (department_id, user_id, role) VALUES ($1, $2, \'manager\') ON CONFLICT (department_id, user_id) DO UPDATE SET role = EXCLUDED.role', [result.rows[0].id, body.headUserId]); await client.query('INSERT INTO team_history (department_id, actor_id, action, detail) VALUES ($1, $2, $3, $4)', [result.rows[0].id, session.userId, 'team_created', result.rows[0].name]); await client.query('COMMIT'); return json(response, 201, result.rows[0]); } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    }
    if (request.url === '/api/users' && request.method === 'GET') {
      const session = requireSession(request, response); if (!session) return;
      const ids = await accessibleDepartmentIds(session); if (!session.isAdmin && !session.isLeader && !ids.length) return json(response, 200, []); const result = session.isAdmin || session.isLeader ? await pool.query(`SELECT u.id, u.email, u.name, u.picture, u.role, COALESCE(json_agg(json_build_object('id', d.id, 'name', d.name, 'role', dm.role)) FILTER (WHERE d.id IS NOT NULL), '[]') AS departments FROM users u LEFT JOIN department_members dm ON dm.user_id = u.id LEFT JOIN departments d ON d.id = dm.department_id GROUP BY u.id ORDER BY u.name`) : await pool.query(`SELECT u.id, u.email, u.name, u.picture, u.role, COALESCE(json_agg(json_build_object('id', d.id, 'name', d.name, 'role', dm.role)) FILTER (WHERE d.id IS NOT NULL), '[]') AS departments FROM users u JOIN department_members visible_dm ON visible_dm.user_id = u.id LEFT JOIN department_members dm ON dm.user_id = u.id LEFT JOIN departments d ON d.id = dm.department_id WHERE visible_dm.department_id = ANY($1::uuid[]) GROUP BY u.id ORDER BY u.name`, [ids]);
      return json(response, 200, result.rows);
    }
    if (request.url === '/api/users' && request.method === 'POST') {
      const session = requireAdmin(request, response); if (!session) return;
      const body = await readBody(request); const result = await pool.query('INSERT INTO users (email, name, role) VALUES ($1, $2, $3) RETURNING id, email, name, role', [body.email.toLowerCase(), body.name, body.role || 'member']);
      return json(response, 201, result.rows[0]);
    }
    if (request.url?.startsWith('/api/users/') && request.method === 'PATCH') {
      const session = requireAdmin(request, response); if (!session) return;
      const id = request.url.split('/')[3]; const body = await readBody(request); const result = await pool.query('UPDATE users SET name = COALESCE($1, name), role = COALESCE($2, role), updated_at = now() WHERE id = $3 RETURNING id, email, name, role', [body.name || null, body.role || null, id]);
      return json(response, 200, result.rows[0] || { error: 'not_found' });
    }
    if (request.url?.startsWith('/api/users/') && request.method === 'DELETE') {
      const session = requireAdmin(request, response); if (!session) return;
      const id = request.url.split('/')[3]; const user = await pool.query('SELECT email FROM users WHERE id = $1', [id]);
      if (user.rows[0]?.email === session.email) return json(response, 400, { error: 'cannot_delete_current_user' });
      await pool.query('DELETE FROM users WHERE id = $1', [id]); return json(response, 204, null);
    }
    if (request.url?.match(/^\/api\/departments\/[^/]+\/members$/) && request.method === 'POST') {
      const session = requireSession(request, response); if (!session) return;
      const id = request.url.split('/')[3]; if (!session.isAdmin && !session.isLeader && !await canManageDepartment(session, id)) return json(response, 403, { error: 'department_manager_required' }); const body = await readBody(request);
      const previous = await pool.query('SELECT role FROM department_members WHERE department_id = $1 AND user_id = $2', [id, body.userId]); const person = await pool.query('SELECT name, email FROM users WHERE id = $1', [body.userId]);
      await pool.query('INSERT INTO department_members (department_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (department_id, user_id) DO UPDATE SET role = EXCLUDED.role', [id, body.userId, body.role || 'teacher']);
      if (!previous.rows[0] || previous.rows[0].role !== (body.role || 'teacher')) await pool.query('INSERT INTO team_history (department_id, actor_id, action, detail) VALUES ($1, $2, $3, $4)', [id, session.userId, previous.rows[0] ? 'member_role_changed' : 'member_added', `${person.rows[0]?.name || person.rows[0]?.email || 'Miembro'} · ${body.role || 'teacher'}`]);
      return json(response, 204, null);
    }
    if (request.url?.match(/^\/api\/departments\/[^/]+\/members\/[^/]+$/) && request.method === 'DELETE') {
      const session = requireSession(request, response); if (!session) return;
      const [, , , departmentId, , userId] = request.url.split('/');
      if (!session.isAdmin && !session.isLeader && !await canManageDepartment(session, departmentId)) return json(response, 403, { error: 'department_manager_required' });
      const person = await pool.query('SELECT name, email FROM users WHERE id = $1', [userId]); await pool.query('DELETE FROM department_members WHERE department_id = $1 AND user_id = $2', [departmentId, userId]); await pool.query('INSERT INTO team_history (department_id, actor_id, action, detail) VALUES ($1, $2, $3, $4)', [departmentId, session.userId, 'member_removed', person.rows[0]?.name || person.rows[0]?.email || 'Miembro']);
      return json(response, 204, null);
    }
    if (request.url?.startsWith('/api/departments/') && request.method === 'PATCH') {
      const session = requireSession(request, response); if (!session) return;
      const id = request.url.split('/')[3]; if (!session.isAdmin && !session.isLeader && !await canManageDepartment(session, id)) return json(response, 403, { error: 'department_manager_required' }); const body = await readBody(request); const previous = await pool.query('SELECT head_user_id FROM departments WHERE id = $1', [id]); const previousPerson = previous.rows[0]?.head_user_id ? await pool.query('SELECT name, email FROM users WHERE id = $1', [previous.rows[0].head_user_id]) : { rows: [] }; const color = departmentColors.has(body.color) ? body.color : null; const result = await pool.query('UPDATE departments SET name = COALESCE($1, name), color = COALESCE($2, color), head_user_id = COALESCE(NULLIF($3, \'\')::uuid, head_user_id), team_type = COALESCE($4, team_type), purpose = COALESCE($5, purpose), cadence = COALESCE($6, cadence), usual_schedule = COALESCE($7, usual_schedule), usual_location = COALESCE($8, usual_location), objectives_visibility = COALESCE($9, objectives_visibility), documents_visibility = COALESCE($10, documents_visibility), minutes_visibility = COALESCE($11, minutes_visibility), members_can_add_documents = COALESCE($12, members_can_add_documents), updated_at = now() WHERE id = $13 RETURNING *', [body.name || null, color, body.headUserId ?? '', body.teamType || null, body.purpose ?? null, body.cadence || null, body.usualSchedule ?? null, body.usualLocation ?? null, ['public', 'team'].includes(body.objectivesVisibility) ? body.objectivesVisibility : null, ['public', 'team'].includes(body.documentsVisibility) ? body.documentsVisibility : null, ['public', 'team'].includes(body.minutesVisibility) ? body.minutesVisibility : null, typeof body.membersCanAddDocuments === 'boolean' ? body.membersCanAddDocuments : null, id]); if (body.headUserId) { await pool.query("UPDATE department_members SET role = 'teacher' WHERE department_id = $1 AND role = 'manager' AND user_id <> $2", [id, body.headUserId]); await pool.query("INSERT INTO department_members (department_id, user_id, role) VALUES ($1, $2, 'manager') ON CONFLICT (department_id, user_id) DO UPDATE SET role = 'manager'", [id, body.headUserId]); if (previous.rows[0]?.head_user_id !== body.headUserId) { const responsible = await pool.query('SELECT name, email FROM users WHERE id = $1', [body.headUserId]); const from = previousPerson.rows[0]?.name || previousPerson.rows[0]?.email || 'Sin responsable'; const to = responsible.rows[0]?.name || responsible.rows[0]?.email || 'Responsable'; await pool.query('INSERT INTO team_history (department_id, actor_id, action, detail) VALUES ($1, $2, $3, $4)', [id, session.userId, 'responsible_changed', `${from} → ${to}`]); } }
      return json(response, 200, result.rows[0] || { error: 'not_found' });
    }
    if (request.url?.startsWith('/api/departments/') && request.method === 'DELETE') {
      const session = requireAdmin(request, response); if (!session) return;
      const id = request.url.split('/')[3]; await pool.query('DELETE FROM departments WHERE id = $1', [id]); return json(response, 204, null);
    }
    if (request.url === '/api/tasks' && request.method === 'GET') {
      const session = requireSession(request, response); if (!session) return;
      const ids = await accessibleDepartmentIds(session); const result = await pool.query(`SELECT t.*, u.name AS assignee_name, d.name AS department_name FROM tasks t JOIN departments d ON d.id = t.department_id LEFT JOIN users u ON u.id = t.assigned_to ${ids ? 'WHERE t.department_id = ANY($1::uuid[])' : ''} ORDER BY t.due_date NULLS LAST, t.created_at DESC`, ids ? [ids] : []);
      return json(response, 200, result.rows);
    }
    if (request.url === '/api/meetings' && request.method === 'GET') {
      const session = requireSession(request, response); if (!session) return;
      const ids = await accessibleDepartmentIds(session); const result = await pool.query(`SELECT m.*, d.name AS department_name, COUNT(ai.id)::int AS agenda_count FROM meetings m JOIN departments d ON d.id = m.department_id LEFT JOIN agenda_items ai ON ai.meeting_id = m.id ${ids ? 'WHERE m.department_id = ANY($1::uuid[])' : ''} GROUP BY m.id, d.name ORDER BY m.starts_at DESC`, ids ? [ids] : []);
      return json(response, 200, result.rows);
    }
    if (request.url === '/api/minutes' && request.method === 'GET') {
      const session = requireSession(request, response); if (!session) return;
      const ids = await accessibleDepartmentIds(session); const result = await pool.query(`SELECT mi.*, m.title AS meeting_title, m.starts_at, m.department_id, d.name AS department_name, COALESCE((SELECT json_agg(json_build_object('id', ma.id, 'content', ma.content, 'assigned_to', ma.assigned_to, 'assignee_name', au.name, 'due_date', ma.due_date) ORDER BY ma.position) FROM minute_agreements ma JOIN users au ON au.id = ma.assigned_to WHERE ma.minute_id = mi.id), '[]'::json) AS agreement_items FROM minutes mi JOIN meetings m ON m.id = mi.meeting_id JOIN departments d ON d.id = m.department_id ${ids ? 'WHERE m.department_id = ANY($1::uuid[])' : ''} ORDER BY mi.updated_at DESC`, ids ? [ids] : []);
      return json(response, 200, result.rows);
    }
    if (request.url === '/api/meetings' && request.method === 'POST') {
      const session = requireSession(request, response); if (!session) return;
      const body = await readBody(request); if (!await canManageDepartment(session, body.departmentId)) return json(response, 403, { error: 'department_manager_required' }); const user = await pool.query('SELECT id FROM users WHERE email = $1', [session.email]); const result = await pool.query('INSERT INTO meetings (department_id, title, starts_at, location, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING *', [body.departmentId, body.title, body.startsAt, body.location || null, user.rows[0]?.id || null]);
      return json(response, 201, result.rows[0]);
    }
    if (request.url?.startsWith('/api/meetings/') && !request.url.endsWith('/minutes') && request.method === 'PATCH') {
      const session = requireSession(request, response); if (!session) return;
      const id = request.url.split('/')[3]; const body = await readBody(request); const current = await pool.query('SELECT department_id FROM meetings WHERE id = $1', [id]); if (!current.rows[0] || !await canManageDepartment(session, body.departmentId || current.rows[0].department_id)) return json(response, 403, { error: 'department_manager_required' }); const result = await pool.query('UPDATE meetings SET department_id = COALESCE($1, department_id), title = COALESCE($2, title), starts_at = COALESCE($3, starts_at), location = COALESCE($4, location), status = COALESCE($5, status), updated_at = now() WHERE id = $6 RETURNING *', [body.departmentId || null, body.title || null, body.startsAt || null, body.location || null, body.status || null, id]);
      return json(response, 200, result.rows[0] || { error: 'not_found' });
    }
    if (request.url?.startsWith('/api/meetings/') && !request.url.endsWith('/minutes') && request.method === 'DELETE') {
      const session = requireAdmin(request, response); if (!session) return;
      const id = request.url.split('/')[3]; await pool.query('DELETE FROM meetings WHERE id = $1', [id]); return json(response, 204, null);
    }
    if (request.url?.startsWith('/api/meetings/') && request.url.endsWith('/minutes') && request.method === 'PATCH') {
      const session = requireSession(request, response); if (!session) return;
      const meetingId = request.url.split('/')[3]; const meeting = await pool.query('SELECT department_id FROM meetings WHERE id = $1', [meetingId]); if (!meeting.rows[0] || !await canManageDepartment(session, meeting.rows[0].department_id)) return json(response, 403, { error: 'department_manager_required' });
      const body = await readBody(request); const agreementItems = Array.isArray(body.agreementItems) ? body.agreementItems.filter(item => item?.content?.trim()) : null;
      if (agreementItems) for (const item of agreementItems) { if (!item.assignedTo || !item.dueDate) return json(response, 400, { error: 'agreement_owner_and_due_date_required' }); const member = await pool.query('SELECT 1 FROM department_members WHERE department_id = $1 AND user_id = $2', [meeting.rows[0].department_id, item.assignedTo]); if (!member.rowCount) return json(response, 400, { error: 'agreement_assignee_not_in_team' }); }
      const user = await pool.query('SELECT id FROM users WHERE email = $1', [session.email]); const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const content = sanitizeRichHtml(body.content); const status = body.status || 'draft'; const attendees = body.attendees || ''; const summary = sanitizeRichHtml(body.summary); const agreements = sanitizeRichHtml(body.agreements); const pending = sanitizeRichHtml(body.pending); const audioUrl = body.audioUrl || null; const editor = user.rows[0]?.id || null;
        const result = await client.query('INSERT INTO minutes (meeting_id, content, status, attendees, summary, agreements, pending, audio_url, edited_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (meeting_id) DO UPDATE SET content = EXCLUDED.content, status = EXCLUDED.status, attendees = EXCLUDED.attendees, summary = EXCLUDED.summary, agreements = EXCLUDED.agreements, pending = EXCLUDED.pending, audio_url = EXCLUDED.audio_url, edited_by = EXCLUDED.edited_by, updated_at = now() RETURNING *', [meetingId, content, status, attendees, summary, agreements, pending, audioUrl, editor]);
        if (agreementItems) { await client.query('DELETE FROM minute_agreements WHERE minute_id = $1', [result.rows[0].id]); for (const [position, item] of agreementItems.entries()) await client.query('INSERT INTO minute_agreements (minute_id, content, assigned_to, due_date, position) VALUES ($1, $2, $3, $4, $5)', [result.rows[0].id, sanitizeRichHtml(item.content), item.assignedTo, item.dueDate, position]); }
        await client.query('COMMIT'); return json(response, 200, result.rows[0]);
      } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    }
    if (request.url?.match(/^\/api\/meetings\/[^/]+\/agenda$/) && request.method === 'GET') {
      const session = requireSession(request, response); if (!session) return;
      const meetingId = request.url.split('/')[3]; const result = await pool.query('SELECT ai.id, ai.title, ai.position, ai.proposed_by, u.name AS proposer_name FROM agenda_items ai LEFT JOIN users u ON u.id = ai.proposed_by WHERE ai.meeting_id = $1 ORDER BY ai.position, ai.created_at', [meetingId]); return json(response, 200, result.rows);
    }
    if (request.url?.match(/^\/api\/meetings\/[^/]+\/agenda$/) && request.method === 'POST') {
      const session = requireSession(request, response); if (!session) return;
      const meetingId = request.url.split('/')[3]; const meeting = await pool.query('SELECT department_id FROM meetings WHERE id = $1', [meetingId]); if (!meeting.rows[0] || !await canManageDepartment(session, meeting.rows[0].department_id)) return json(response, 403, { error: 'department_manager_required' }); const body = await readBody(request); await pool.query('DELETE FROM agenda_items WHERE meeting_id = $1', [meetingId]); const titles = Array.isArray(body.items) ? body.items : []; await Promise.all(titles.filter(Boolean).map((title, position) => pool.query('INSERT INTO agenda_items (meeting_id, title, position) VALUES ($1, $2, $3)', [meetingId, title, position]))); return json(response, 204, null);
    }
    if (request.url?.match(/^\/api\/meetings\/[^/]+\/agenda-items$/) && request.method === 'POST') {
      const session = requireSession(request, response); if (!session) return;
      const meetingId = request.url.split('/')[3]; const meeting = await pool.query('SELECT department_id FROM meetings WHERE id = $1', [meetingId]); const allowed = meeting.rows[0] && (await accessibleDepartmentIds(session))?.includes(meeting.rows[0].department_id); if (!session.isAdmin && !allowed) return json(response, 403, { error: 'department_member_required' }); const body = await readBody(request); const result = await pool.query('INSERT INTO agenda_items (meeting_id, title, position, proposed_by) VALUES ($1, $2, (SELECT COALESCE(MAX(position), -1) + 1 FROM agenda_items WHERE meeting_id = $1), $3) RETURNING *', [meetingId, body.title, session.userId || null]); return json(response, 201, result.rows[0]);
    }
    if (request.url?.match(/^\/api\/meetings\/[^/]+\/transcribe$/) && request.method === 'POST') {
      const session = requireSession(request, response); if (!session) return;
      const meetingId = request.url.split('/')[3]; const meeting = await pool.query('SELECT department_id FROM meetings WHERE id = $1', [meetingId]); if (!meeting.rows[0] || !await canManageDepartment(session, meeting.rows[0].department_id)) return json(response, 403, { error: 'department_manager_required' });
      const mimeType = audioMimeType(request); if (!mimeType) return json(response, 400, { error: 'unsupported_audio_format' }); const audio = await readBinary(request); if (!audio.length) return json(response, 400, { error: 'audio_required' }); const filename = decodeURIComponent(request.headers['x-file-name'] || 'reunion-audio'); console.log(`Transcribiendo audio local: ${mimeType}, ${audio.length} bytes`);
      const form = new FormData(); form.append('audio', new Blob([audio], { type: mimeType }), filename); const whisper = await fetch(`${process.env.WHISPER_URL || 'http://whisper:8000'}/transcribe`, { method: 'POST', body: form }); if (!whisper.ok) return json(response, 503, { error: 'whisper_unavailable' }); const transcript = (await whisper.json()).transcript; const agenda = await pool.query('SELECT title FROM agenda_items WHERE meeting_id = $1 ORDER BY position, created_at', [meetingId]); const draft = await structureTranscript(transcript, agenda.rows.map(item => item.title)); return json(response, 200, { transcript, ...draft });
    }
    if (request.url?.match(/^\/api\/agreements\/[^/]+$/) && request.method === 'PATCH') {
      const session = requireSession(request, response); if (!session) return; const agreementId = request.url.split('/')[3]; const agreement = await pool.query('SELECT ma.minute_id, m.department_id FROM minute_agreements ma JOIN minutes mi ON mi.id = ma.minute_id JOIN meetings m ON m.id = mi.meeting_id WHERE ma.id = $1', [agreementId]); if (!agreement.rows[0] || !await canManageDepartment(session, agreement.rows[0].department_id)) return json(response, 403, { error: 'department_manager_required' }); const body = await readBody(request); const assignedTo = body.assignedTo; const dueDate = body.dueDate; if (!assignedTo || !dueDate) return json(response, 400, { error: 'agreement_owner_and_due_date_required' }); const member = await pool.query('SELECT 1 FROM department_members WHERE department_id = $1 AND user_id = $2', [agreement.rows[0].department_id, assignedTo]); if (!member.rowCount) return json(response, 400, { error: 'agreement_assignee_not_in_team' }); await pool.query('UPDATE minute_agreements SET assigned_to = $1, due_date = $2 WHERE id = $3', [assignedTo, dueDate, agreementId]); return json(response, 204, null);
    }
    if (request.url?.startsWith('/api/minutes/') && request.method === 'DELETE') {
      const session = requireSession(request, response); if (!session) return;
      const id = request.url.split('/')[3]; const minute = await pool.query('SELECT m.department_id FROM minutes mi JOIN meetings m ON m.id = mi.meeting_id WHERE mi.id = $1', [id]); if (!minute.rows[0] || !await canManageDepartment(session, minute.rows[0].department_id)) return json(response, 403, { error: 'department_manager_required' }); await pool.query('DELETE FROM minutes WHERE id = $1', [id]); return json(response, 204, null);
    }
    if (request.url?.match(/^\/api\/minutes\/[^/]+\/send$/) && request.method === 'POST') {
      const session = requireSession(request, response); if (!session) return;
      const id = request.url.split('/')[3]; const minute = await pool.query(`SELECT mi.*, m.department_id, m.title AS meeting_title, m.starts_at, d.name AS department_name FROM minutes mi JOIN meetings m ON m.id = mi.meeting_id JOIN departments d ON d.id = m.department_id WHERE mi.id = $1`, [id]); if (!minute.rows[0] || !await canManageDepartment(session, minute.rows[0].department_id)) return json(response, 403, { error: 'department_manager_required' });
      const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = process.env; if (!SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASSWORD || !SMTP_FROM) return json(response, 503, { error: 'smtp_not_configured' });
      const recipients = await pool.query('SELECT u.email FROM department_members dm JOIN users u ON u.id = dm.user_id WHERE dm.department_id = $1', [minute.rows[0].department_id]); if (!recipients.rowCount) return json(response, 400, { error: 'no_department_members' });
      const transporter = nodemailer.createTransport({ host: SMTP_HOST, port: Number(SMTP_PORT), secure: Number(SMTP_PORT) === 465, auth: { user: SMTP_USER, pass: SMTP_PASSWORD } }); const current = minute.rows[0];
      const date = new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'numeric', year: '2-digit' }).format(new Date(current.starts_at)); const subject = `Acta reunión Equipo de ${current.department_name} (${date})`; const sections = [['Asistentes', current.attendees || 'No indicados'], ['Resumen', current.summary], ['Puntos tratados', current.content], ['Acuerdos', current.agreements], ['Pendientes para la próxima', current.pending]]; const html = `<div style="font-family:Arial,sans-serif;line-height:1.5;color:#25282c"><h2>${escapeEmailHtml(subject)}</h2>${sections.map(([title, content]) => `<div style="margin:0 0 18px"><p style="margin:0 0 4px;font-weight:700;font-size:16px"><strong>${title}</strong></p><div>${sanitizeRichHtml(content || 'Sin información')}</div></div>`).join('')}</div>`; await transporter.sendMail({ from: SMTP_FROM, to: SMTP_FROM, bcc: recipients.rows.map(row => row.email), subject, text: sections.map(([title, content]) => `${title}\n${richHtmlToText(content || 'Sin información')}`).join('\n\n'), html });
      const result = await pool.query(`UPDATE minutes SET status = 'sent', sent_at = now(), updated_at = now() WHERE id = $1 RETURNING *`, [id]); return json(response, 200, result.rows[0]);
    }
    if (request.url === '/api/tasks' && request.method === 'POST') {
      const session = requireSession(request, response); if (!session) return;
      const body = await readBody(request); if (!await canManageDepartment(session, body.departmentId)) return json(response, 403, { error: 'department_manager_required' }); if (!body.assignedTo || !body.dueDate) return json(response, 400, { error: 'task_owner_and_due_date_required' }); const member = await pool.query('SELECT 1 FROM department_members WHERE department_id = $1 AND user_id = $2', [body.departmentId, body.assignedTo]); if (!member.rowCount) return json(response, 400, { error: 'task_assignee_not_in_team' }); const user = await pool.query('SELECT id FROM users WHERE email = $1', [session.email]); const result = await pool.query('INSERT INTO tasks (department_id, meeting_id, title, description, assigned_to, due_date, status, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *', [body.departmentId, body.meetingId || null, body.title, body.description || null, body.assignedTo, body.dueDate, body.status || 'pending', user.rows[0]?.id || null]);
      return json(response, 201, result.rows[0]);
    }
    if (request.url?.startsWith('/api/tasks/') && request.method === 'PATCH') {
      const session = requireSession(request, response); if (!session) return;
      const id = request.url.split('/')[3]; const body = await readBody(request); const current = await pool.query('SELECT department_id, assigned_to, due_date FROM tasks WHERE id = $1', [id]); const ownCompletion = body.status && !body.title && !body.description && !body.assignedTo && !body.dueDate && !body.departmentId && current.rows[0]?.assigned_to === session.userId; if (!current.rows[0] || (!ownCompletion && !await canManageDepartment(session, body.departmentId || current.rows[0].department_id))) return json(response, 403, { error: 'department_manager_required' }); const editingTaskDetails = Boolean(body.title || body.description || body.assignedTo || body.dueDate || body.departmentId); if (editingTaskDetails) { const assignedTo = body.assignedTo || current.rows[0].assigned_to; const dueDate = body.dueDate || current.rows[0].due_date; const departmentId = body.departmentId || current.rows[0].department_id; if (!assignedTo || !dueDate) return json(response, 400, { error: 'task_owner_and_due_date_required' }); const member = await pool.query('SELECT 1 FROM department_members WHERE department_id = $1 AND user_id = $2', [departmentId, assignedTo]); if (!member.rowCount) return json(response, 400, { error: 'task_assignee_not_in_team' }); } const result = await pool.query('UPDATE tasks SET department_id = COALESCE($1, department_id), title = COALESCE($2, title), description = COALESCE($3, description), assigned_to = COALESCE($4, assigned_to), due_date = COALESCE($5, due_date), status = COALESCE($6, status), updated_at = now() WHERE id = $7 RETURNING *', [body.departmentId || null, body.title || null, body.description || null, body.assignedTo || null, body.dueDate || null, body.status || null, id]);
      return json(response, 200, result.rows[0] || { error: 'not_found' });
    }
    if (request.url?.startsWith('/api/tasks/') && request.method === 'DELETE') {
      const session = requireSession(request, response); if (!session) return;
      const id = request.url.split('/')[3]; const task = await pool.query('SELECT department_id FROM tasks WHERE id = $1', [id]); if (!task.rows[0] || !await canManageDepartment(session, task.rows[0].department_id)) return json(response, 403, { error: 'department_manager_required' }); await pool.query('DELETE FROM tasks WHERE id = $1', [id]); return json(response, 204, null);
    }
    const requested = new URL(request.url, appUrl).pathname;
    const file = requested === '/' || requested.startsWith('/equipos/') || requested === '/direccion/notas' ? 'index.html' : requested.slice(1);
    const filePath = path.resolve(root, file);
    if (!filePath.startsWith(root) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return send(response, 404, 'Not found');
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
    const cacheControl = ['.html', '.webmanifest'].includes(path.extname(filePath)) || path.basename(filePath) === 'service-worker.js' ? 'no-store, no-cache, must-revalidate' : 'public, max-age=300';
    send(response, 200, fs.readFileSync(filePath), { 'Content-Type': types[path.extname(filePath)] || 'application/octet-stream', 'Cache-Control': cacheControl });
  } catch (error) { console.error(error); send(response, 500, 'Error interno'); }
});
async function start() {
  await pool.query(schema);
  sendTaskReminders().catch(error => console.error('No se pudieron enviar recordatorios', error));
  setInterval(() => sendTaskReminders().catch(error => console.error('No se pudieron enviar recordatorios', error)), 30 * 60 * 1000);
  server.listen(port, '0.0.0.0', () => console.log(`Reuniones escuchando en ${port}`));
}
start().catch(error => { console.error('No se pudo inicializar PostgreSQL', error); process.exit(1); });
