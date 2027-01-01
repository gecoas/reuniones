import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

if (process.env.NODE_ENV !== 'test' || !process.env.TEST_DATABASE_URL) throw new Error('Seed bloqueada: exige NODE_ENV=test y TEST_DATABASE_URL');
const database = new URL(process.env.TEST_DATABASE_URL);
if (database.pathname !== '/reuniones_test' || process.env.APP_URL?.startsWith('https://')) throw new Error('Seed bloqueada: solo admite la base local reunions_test y una URL no productiva');
const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ids = {
  director: '00000000-0000-4000-8000-000000000001', responsible: '00000000-0000-4000-8000-000000000002',
  member: '00000000-0000-4000-8000-000000000003', outsider: '00000000-0000-4000-8000-000000000004',
  weekly: '00000000-0000-4000-8000-000000000011', monthly: '00000000-0000-4000-8000-000000000012',
  planned: '00000000-0000-4000-8000-000000000021', held: '00000000-0000-4000-8000-000000000022',
  sentMeeting: '00000000-0000-4000-8000-000000000023', incompleteMeeting: '00000000-0000-4000-8000-000000000024',
  draftMinute: '00000000-0000-4000-8000-000000000031', sentMinute: '00000000-0000-4000-8000-000000000032',
  incompleteMinute: '00000000-0000-4000-8000-000000000033', note: '00000000-0000-4000-8000-000000000041',
  objective: '00000000-0000-4000-8000-000000000051', document: '00000000-0000-4000-8000-000000000061', calendarPeriod: '00000000-0000-4000-8000-000000000062',
  overdueAgreement: '00000000-0000-4000-8000-000000000071', incompleteAgreement: '00000000-0000-4000-8000-000000000072',
  missingOwnerAgreement: '00000000-0000-4000-8000-000000000073', missingDateAgreement: '00000000-0000-4000-8000-000000000074'
};
const dateOnly = value => value.toISOString().slice(0, 10);
const now = new Date();
const plusDays = days => new Date(now.getTime() + days * 86400000);
const madridYear = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Madrid', year: 'numeric' }).format(now));
const madridMonth = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Madrid', month: 'numeric' }).format(now));
const schoolYearStart = madridMonth >= 8 ? madridYear : madridYear - 1;
const schoolYear = `${schoolYearStart}-${schoolYearStart + 1}`;

try {
  const schema = fs.readFileSync(path.join(root, 'schema.sql'), 'utf8');
  await pool.query(schema);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`INSERT INTO users (id,email,name,role) VALUES
      ($1,'prueba.direccion@alcaste-lasfuentes.com','Prueba Dirección','member'),
      ($2,'prueba.responsable@alcaste-lasfuentes.com','Prueba Responsable','member'),
      ($3,'prueba.miembro@alcaste-lasfuentes.com','Prueba Miembro','member'),
      ($4,'prueba.ajeno@alcaste-lasfuentes.com','Prueba Personal Ajeno','member')
      ON CONFLICT (id) DO UPDATE SET email=EXCLUDED.email,name=EXCLUDED.name,role=EXCLUDED.role,updated_at=now()`, [ids.director, ids.responsible, ids.member, ids.outsider]);
    await client.query('INSERT INTO leadership_members (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [ids.director]);
    await client.query(`INSERT INTO departments (id,name,color,head_user_id,team_type,purpose,cadence,usual_schedule,usual_location,objectives_visibility,documents_visibility,minutes_visibility,agenda_cutoff_days)
      VALUES ($1,'Equipo de prueba semanal','blue',$3,'area','Equipo sintético para pruebas automatizadas','weekly','Lunes 10:00','Sala test','public','team','team',1),
             ($2,'Comisión de prueba mensual','purple',$3,'commission','Equipo sensible sintético de prueba','monthly','Primer jueves 12:00','Sala test','team','team','team',1)
      ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,head_user_id=EXCLUDED.head_user_id,team_type=EXCLUDED.team_type,purpose=EXCLUDED.purpose,cadence=EXCLUDED.cadence,usual_schedule=EXCLUDED.usual_schedule,usual_location=EXCLUDED.usual_location,objectives_visibility=EXCLUDED.objectives_visibility,documents_visibility=EXCLUDED.documents_visibility,minutes_visibility=EXCLUDED.minutes_visibility,agenda_cutoff_days=EXCLUDED.agenda_cutoff_days,updated_at=now()`, [ids.weekly, ids.monthly, ids.responsible]);
    await client.query('DELETE FROM department_members WHERE department_id = ANY($1::uuid[])', [[ids.weekly, ids.monthly]]);
    await client.query(`INSERT INTO department_members (department_id,user_id,role) VALUES
      ($1,$2,'manager'),($1,$3,'teacher'),($4,$2,'teacher')
      ON CONFLICT (department_id,user_id) DO UPDATE SET role=EXCLUDED.role`, [ids.weekly, ids.responsible, ids.member, ids.monthly]);
    await client.query(`INSERT INTO meetings (id,department_id,title,starts_at,ends_at,location,status,status_reason,created_by,secretary_id,secretary_can_send) VALUES
      ($1,$2,'Convocatoria semanal de prueba',$3,$4,'Sala test','planned','',$5,NULL,FALSE),
      ($6,$2,'Reunión celebrada de prueba',$7,$8,'Sala test','held','',$5,$13,FALSE),
      ($9,$2,'Acta enviada con acuerdo vencido',$10,$11,'Sala test','held','',$5,$13,FALSE),
      ($12,$2,'Borrador con acuerdo incompleto',$7,$8,'Sala test','held','',$5,$13,TRUE)
      ON CONFLICT (id) DO UPDATE SET starts_at=EXCLUDED.starts_at,ends_at=EXCLUDED.ends_at,status=EXCLUDED.status,status_reason=EXCLUDED.status_reason,secretary_id=EXCLUDED.secretary_id,secretary_can_send=EXCLUDED.secretary_can_send,updated_at=now()`, [ids.planned, ids.weekly, plusDays(7), plusDays(7.5), ids.responsible, ids.held, plusDays(-1), now, ids.sentMeeting, plusDays(-30), plusDays(-30).toISOString(), ids.incompleteMeeting, ids.member]);
    await client.query('DELETE FROM minutes WHERE meeting_id=$1', [ids.planned]);
    await client.query('DELETE FROM minute_versions WHERE minute_id = ANY($1::uuid[])', [[ids.sentMinute, ids.draftMinute, ids.incompleteMinute]]);
    await client.query('DELETE FROM minute_point_results WHERE minute_id = ANY($1::uuid[])', [[ids.sentMinute, ids.draftMinute, ids.incompleteMinute]]);
    await client.query('DELETE FROM minute_reads WHERE minute_id = ANY($1::uuid[])', [[ids.sentMinute, ids.draftMinute, ids.incompleteMinute]]);
    await client.query('DELETE FROM minute_agreement_events WHERE minute_id = ANY($1::uuid[])', [[ids.sentMinute, ids.draftMinute, ids.incompleteMinute]]);
    await client.query('DELETE FROM minute_submission_reminder_log WHERE minute_id = ANY($1::uuid[])', [[ids.sentMinute, ids.draftMinute, ids.incompleteMinute]]);
    await client.query('DELETE FROM meeting_reminder_log WHERE meeting_id = ANY($1::uuid[])', [[ids.planned, ids.held, ids.sentMeeting, ids.incompleteMeeting]]);
    await client.query('DELETE FROM agenda_items WHERE meeting_id = ANY($1::uuid[])', [[ids.planned, ids.held, ids.sentMeeting, ids.incompleteMeeting]]);
    await client.query(`INSERT INTO agenda_items (meeting_id,title,position,proposed_by,origin,note,document_url) VALUES ($1,'Punto con documento previo',0,$2,'proposed','Revisar el documento antes de la reunión','https://example.test/previo')`, [ids.planned, ids.member]);
    await client.query(`INSERT INTO team_documents (id,department_id,title,url,description,visibility,pinned,created_by) VALUES ($1,$2,'Documento previo de prueba','https://example.test/previo','Documento sintético','team',FALSE,$3) ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title,url=EXCLUDED.url,description=EXCLUDED.description,visibility=EXCLUDED.visibility`, [ids.document, ids.weekly, ids.responsible]);
    await client.query(`INSERT INTO minutes (id,meeting_id,content,status,attendees,summary,agreements,pending,edited_by,version_number,sent_at,postponements_confirmed) VALUES
      ($1,$2,'Punto pendiente de redactar','draft','Prueba Miembro','','','', $3,1,NULL,FALSE),
      ($4,$5,'Contenido del acta enviada','sent','Prueba Responsable','Resumen enviado','Acuerdo sintético vencido','',$6,1,now()-interval '3 days',TRUE),
      ($7,$8,'Borrador que debe bloquear el envío','draft','Prueba Miembro','','','', $9,1,NULL,FALSE)
      ON CONFLICT (meeting_id) DO UPDATE SET content=EXCLUDED.content,status=EXCLUDED.status,attendees=EXCLUDED.attendees,summary=EXCLUDED.summary,agreements=EXCLUDED.agreements,pending=EXCLUDED.pending,edited_by=EXCLUDED.edited_by,version_number=EXCLUDED.version_number,sent_at=EXCLUDED.sent_at,postponements_confirmed=EXCLUDED.postponements_confirmed,draft_revision=0,updated_at=now()`, [ids.draftMinute, ids.held, ids.member, ids.sentMinute, ids.sentMeeting, ids.responsible, ids.incompleteMinute, ids.incompleteMeeting, ids.member]);
    await client.query('DELETE FROM minute_attendance WHERE minute_id = ANY($1::uuid[])', [[ids.draftMinute, ids.sentMinute, ids.incompleteMinute]]);
    await client.query(`INSERT INTO minute_attendance (minute_id,version_number,user_id,status) VALUES
      ($1,1,$2,'present'),($1,1,$3,'excused_absent'),($4,1,$2,'present')`, [ids.draftMinute, ids.member, ids.responsible, ids.incompleteMinute]);
    await client.query('DELETE FROM minute_agreements WHERE minute_id = ANY($1::uuid[])', [[ids.sentMinute, ids.incompleteMinute]]);
    await client.query(`INSERT INTO minute_agreements (id,minute_id,content,assigned_to,due_date,position,version_number,status,outcome_note) VALUES
      ($1,$2,'Acuerdo de prueba vencido',$3,$4,0,1,'pending',''),
      ($5,$6,'Acuerdo sin responsable ni fecha',NULL,NULL,0,1,'pending',''),
      ($7,$6,'Acuerdo sin responsable',NULL,$8,1,1,'pending',''),
      ($9,$6,'Acuerdo sin fecha',$3,NULL,2,1,'pending','')`, [ids.overdueAgreement, ids.sentMinute, ids.member, dateOnly(plusDays(-3)), ids.incompleteAgreement, ids.incompleteMinute, ids.missingOwnerAgreement, dateOnly(plusDays(8)), ids.missingDateAgreement]);
    await client.query(`INSERT INTO team_objectives (id,department_id,school_year,title,responsible_id,due_date,indicator,status,risk_reason,visibility,created_by,updated_by) VALUES ($1,$2,$3,'Objetivo de prueba en riesgo',$4,$5,'Indicador sintético','at_risk','Dependencia de prueba','team',$4,$4) ON CONFLICT (id) DO UPDATE SET department_id=EXCLUDED.department_id,school_year=EXCLUDED.school_year,title=EXCLUDED.title,responsible_id=EXCLUDED.responsible_id,due_date=EXCLUDED.due_date,indicator=EXCLUDED.indicator,status=EXCLUDED.status,risk_reason=EXCLUDED.risk_reason,visibility=EXCLUDED.visibility,archived=FALSE,updated_at=now()`, [ids.objective, ids.monthly, schoolYear, ids.responsible, dateOnly(plusDays(30))]);
    await client.query(`INSERT INTO private_notes (id,department_id,owner_id,created_by,subject,kind,status,linked_meeting_id,linked_minute_id) VALUES ($1,$2,$3,$3,'SECRETO DE PRUEBA — no debe aparecer en acta/PDF','needs_response','unread',$4,$5) ON CONFLICT (id) DO UPDATE SET department_id=EXCLUDED.department_id,owner_id=EXCLUDED.owner_id,created_by=EXCLUDED.created_by,subject=EXCLUDED.subject,kind=EXCLUDED.kind,status='unread',linked_meeting_id=EXCLUDED.linked_meeting_id,linked_minute_id=EXCLUDED.linked_minute_id,updated_at=now()`, [ids.note, ids.weekly, ids.responsible, ids.sentMeeting, ids.sentMinute]);
    await client.query(`INSERT INTO school_calendar_periods (id,school_year,title,starts_on,ends_on,created_by) VALUES ($1,$2,'Periodo no lectivo sintético',$3,$4,$5) ON CONFLICT (id) DO UPDATE SET school_year=EXCLUDED.school_year,title=EXCLUDED.title,starts_on=EXCLUDED.starts_on,ends_on=EXCLUDED.ends_on,created_by=EXCLUDED.created_by`, [ids.calendarPeriod, schoolYear, dateOnly(plusDays(1)), dateOnly(plusDays(3)), ids.director]);
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  await pool.query(`CREATE TABLE IF NOT EXISTS test_impersonation_audit (id BIGSERIAL PRIMARY KEY, impersonated_user_id UUID NOT NULL REFERENCES users(id), remote_address TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  process.stdout.write(`${JSON.stringify({ ids, schoolYear })}\n`);
} finally { await pool.end(); }
