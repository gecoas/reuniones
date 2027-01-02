CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  picture TEXT,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'manager', 'member'));

CREATE TABLE IF NOT EXISTS school_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  name TEXT NOT NULL DEFAULT 'IES Monteverde',
  logo_url TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE school_settings ADD COLUMN IF NOT EXISTS minute_send_due_lective_days INTEGER NOT NULL DEFAULT 3 CHECK (minute_send_due_lective_days BETWEEN 1 AND 30);

INSERT INTO school_settings (id, name) VALUES (TRUE, 'IES Monteverde') ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS school_calendar_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_year TEXT NOT NULL,
  title TEXT NOT NULL,
  starts_on DATE NOT NULL,
  ends_on DATE NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on)
);
CREATE INDEX IF NOT EXISTS school_calendar_periods_year_dates_idx ON school_calendar_periods (school_year, starts_on, ends_on);

CREATE TABLE IF NOT EXISTS departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL DEFAULT 'coral',
  head_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE departments ADD COLUMN IF NOT EXISTS team_type TEXT NOT NULL DEFAULT 'area';
ALTER TABLE departments ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT '';
ALTER TABLE departments ADD COLUMN IF NOT EXISTS cadence TEXT NOT NULL DEFAULT 'monthly';
ALTER TABLE departments ADD COLUMN IF NOT EXISTS usual_schedule TEXT NOT NULL DEFAULT '';
ALTER TABLE departments ADD COLUMN IF NOT EXISTS usual_location TEXT NOT NULL DEFAULT '';
ALTER TABLE departments ADD COLUMN IF NOT EXISTS objectives_visibility TEXT NOT NULL DEFAULT 'public';
ALTER TABLE departments ADD COLUMN IF NOT EXISTS documents_visibility TEXT NOT NULL DEFAULT 'team';
ALTER TABLE departments ADD COLUMN IF NOT EXISTS minutes_visibility TEXT NOT NULL DEFAULT 'team';
ALTER TABLE departments ADD COLUMN IF NOT EXISTS members_can_add_documents BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE departments ADD COLUMN IF NOT EXISTS agenda_cutoff_days INTEGER NOT NULL DEFAULT 1 CHECK (agenda_cutoff_days BETWEEN 0 AND 30);

CREATE TABLE IF NOT EXISTS department_members (
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'teacher' CHECK (role IN ('teacher', 'manager')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (department_id, user_id)
);

CREATE TABLE IF NOT EXISTS leadership_members (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  added_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS department_objectives (
  department_id UUID PRIMARY KEY REFERENCES departments(id) ON DELETE CASCADE,
  school_year TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS team_objectives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  school_year TEXT NOT NULL,
  title TEXT NOT NULL CHECK (char_length(title) <= 140),
  responsible_id UUID NOT NULL REFERENCES users(id),
  due_date DATE NOT NULL,
  indicator TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT '',
  period TEXT NOT NULL DEFAULT 'course',
  status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'in_progress', 'at_risk', 'achieved', 'not_achieved')),
  risk_reason TEXT NOT NULL DEFAULT '',
  closure_evidence TEXT NOT NULL DEFAULT '',
  learning TEXT NOT NULL DEFAULT '',
  decision TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'inherited' CHECK (visibility IN ('inherited', 'team')),
  predecessor_id UUID REFERENCES team_objectives(id) ON DELETE SET NULL,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS objective_milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  objective_id UUID NOT NULL REFERENCES team_objectives(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  due_date DATE,
  position INTEGER NOT NULL DEFAULT 0,
  completed_at TIMESTAMPTZ,
  completed_by UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS objective_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  objective_id UUID NOT NULL REFERENCES team_objectives(id) ON DELETE CASCADE,
  term TEXT NOT NULL,
  author_id UUID REFERENCES users(id) ON DELETE SET NULL,
  resulting_status TEXT NOT NULL CHECK (resulting_status IN ('not_started', 'in_progress', 'at_risk', 'achieved', 'not_achieved')),
  note TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS objective_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  objective_id UUID NOT NULL REFERENCES team_objectives(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE department_members ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'teacher';
ALTER TABLE department_members DROP CONSTRAINT IF EXISTS department_members_role_check;
ALTER TABLE department_members ADD CONSTRAINT department_members_role_check CHECK (role IN ('teacher', 'manager'));

CREATE TABLE IF NOT EXISTS meetings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  location TEXT,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'held', 'cancelled')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE meetings ADD COLUMN IF NOT EXISTS ends_at TIMESTAMPTZ;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS status_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS secretary_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS secretary_can_send BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE meetings DROP CONSTRAINT IF EXISTS meetings_status_check;
ALTER TABLE meetings ADD CONSTRAINT meetings_status_check CHECK (status IN ('planned', 'held', 'no_show', 'cancelled'));

CREATE TABLE IF NOT EXISTS agenda_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  proposed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE agenda_items ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'proposed';
ALTER TABLE agenda_items ADD COLUMN IF NOT EXISTS source_meeting_id UUID REFERENCES meetings(id) ON DELETE SET NULL;
ALTER TABLE agenda_items ADD COLUMN IF NOT EXISTS note TEXT NOT NULL DEFAULT '';
ALTER TABLE agenda_items ADD COLUMN IF NOT EXISTS document_url TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS minutes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL UNIQUE REFERENCES meetings(id) ON DELETE CASCADE,
  content TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'review', 'sent')),
  edited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE minutes ADD COLUMN IF NOT EXISTS attendees TEXT NOT NULL DEFAULT '';
ALTER TABLE minutes ADD COLUMN IF NOT EXISTS summary TEXT NOT NULL DEFAULT '';
ALTER TABLE minutes ADD COLUMN IF NOT EXISTS agreements TEXT NOT NULL DEFAULT '';
ALTER TABLE minutes ADD COLUMN IF NOT EXISTS pending TEXT NOT NULL DEFAULT '';
ALTER TABLE minutes ADD COLUMN IF NOT EXISTS audio_url TEXT;
ALTER TABLE minutes ADD COLUMN IF NOT EXISTS version_number INTEGER NOT NULL DEFAULT 1;
ALTER TABLE minutes ADD COLUMN IF NOT EXISTS correction_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE minutes ADD COLUMN IF NOT EXISTS postponements_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE minutes ADD COLUMN IF NOT EXISTS draft_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE school_settings ADD COLUMN IF NOT EXISTS email_from_name TEXT;
ALTER TABLE school_settings ADD COLUMN IF NOT EXISTS email_from_address TEXT;

CREATE TABLE IF NOT EXISTS minute_agreements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  minute_id UUID NOT NULL REFERENCES minutes(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  assigned_to UUID NOT NULL REFERENCES users(id),
  due_date DATE NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE minute_agreements ADD COLUMN IF NOT EXISTS objective_id UUID REFERENCES team_objectives(id) ON DELETE SET NULL;
ALTER TABLE minute_agreements ADD COLUMN IF NOT EXISTS version_number INTEGER NOT NULL DEFAULT 1;
ALTER TABLE minute_agreements ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE minute_agreements ADD COLUMN IF NOT EXISTS outcome_note TEXT NOT NULL DEFAULT '';
ALTER TABLE minute_agreements ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
ALTER TABLE minute_agreements ADD COLUMN IF NOT EXISTS completed_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE minute_agreements ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE minute_agreements ADD COLUMN IF NOT EXISTS lineage_id UUID;
UPDATE minute_agreements SET lineage_id = id WHERE lineage_id IS NULL;
ALTER TABLE minute_agreements ALTER COLUMN lineage_id SET NOT NULL;
ALTER TABLE minute_agreements ALTER COLUMN lineage_id DROP DEFAULT;
CREATE OR REPLACE FUNCTION preserve_minute_agreement_lineage() RETURNS trigger AS $$
BEGIN
  IF NEW.lineage_id IS NULL THEN
    SELECT ma.lineage_id INTO NEW.lineage_id FROM minute_agreements ma
    WHERE ma.minute_id = NEW.minute_id AND ma.position = NEW.position AND ma.version_number < NEW.version_number
    ORDER BY ma.version_number DESC LIMIT 1;
    IF NEW.lineage_id IS NULL THEN NEW.lineage_id := gen_random_uuid(); END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS minute_agreement_lineage_before_insert ON minute_agreements;
CREATE TRIGGER minute_agreement_lineage_before_insert BEFORE INSERT ON minute_agreements
FOR EACH ROW EXECUTE FUNCTION preserve_minute_agreement_lineage();

CREATE TABLE IF NOT EXISTS minute_agreement_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  minute_id UUID NOT NULL REFERENCES minutes(id) ON DELETE CASCADE,
  lineage_id UUID NOT NULL,
  version_number INTEGER NOT NULL,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (action IN ('status_changed', 'due_date_changed', 'owner_changed')),
  old_status TEXT,
  new_status TEXT,
  old_due_date DATE,
  new_due_date DATE,
  old_assigned_to UUID,
  new_assigned_to UUID,
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS minute_agreement_events_lineage_idx ON minute_agreement_events (minute_id, lineage_id, created_at DESC);
ALTER TABLE minute_agreements ALTER COLUMN assigned_to DROP NOT NULL;
ALTER TABLE minute_agreements ALTER COLUMN due_date DROP NOT NULL;
ALTER TABLE minute_agreements DROP CONSTRAINT IF EXISTS minute_agreements_status_check;
ALTER TABLE minute_agreements ADD CONSTRAINT minute_agreements_status_check CHECK (status IN ('pending', 'in_progress', 'done', 'not_done'));

CREATE TABLE IF NOT EXISTS minute_versions (
  minute_id UUID NOT NULL REFERENCES minutes(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL,
  attendees TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  agreements TEXT NOT NULL DEFAULT '',
  pending TEXT NOT NULL DEFAULT '',
  edited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ,
  correction_reason TEXT NOT NULL DEFAULT '',
  postponements_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (minute_id, version_number)
);
ALTER TABLE minute_versions ADD COLUMN IF NOT EXISTS postponements_confirmed BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS minute_reads (
  minute_id UUID NOT NULL REFERENCES minutes(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (minute_id, version_number, user_id)
);
CREATE TABLE IF NOT EXISTS minute_submission_reminder_log (
  minute_id UUID PRIMARY KEY REFERENCES minutes(id) ON DELETE CASCADE,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS meeting_reminder_log (
  meeting_id UUID PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS minute_attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  minute_id UUID NOT NULL REFERENCES minutes(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  guest_name TEXT NOT NULL DEFAULT '',
  is_guest BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL CHECK (status IN ('present','excused_absent','absent')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((is_guest AND guest_name <> '') OR (NOT is_guest AND user_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS minute_attendance_member_version_idx ON minute_attendance (minute_id, version_number, user_id) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS minute_point_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  minute_id UUID NOT NULL REFERENCES minutes(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  agenda_item_id UUID REFERENCES agenda_items(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  outcome TEXT CHECK (outcome IN ('agreed', 'informative', 'postponed')),
  postponement_reason TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE minute_point_results ALTER COLUMN outcome DROP NOT NULL;
ALTER TABLE minute_point_results ADD COLUMN IF NOT EXISTS postponed_into_meeting_id UUID REFERENCES meetings(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS team_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'team' CHECK (visibility IN ('public', 'team')),
  pinned BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS team_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS private_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES users(id),
  created_by UUID NOT NULL REFERENCES users(id),
  subject TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('information', 'needs_response', 'urgent')),
  status TEXT NOT NULL DEFAULT 'unread' CHECK (status IN ('unread', 'read', 'responded', 'closed', 'withdrawn')),
  linked_meeting_id UUID REFERENCES meetings(id) ON DELETE SET NULL,
  linked_minute_id UUID REFERENCES minutes(id) ON DELETE SET NULL,
  closed_at TIMESTAMPTZ,
  closed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS private_note_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id UUID NOT NULL REFERENCES private_notes(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  edited_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS private_note_reads (
  note_id UUID NOT NULL REFERENCES private_notes(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (note_id, user_id)
);

CREATE TABLE IF NOT EXISTS private_note_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id UUID NOT NULL REFERENCES private_notes(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  meeting_id UUID REFERENCES meetings(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
  due_date DATE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'done')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reminder_settings (
  department_id UUID PRIMARY KEY REFERENCES departments(id) ON DELETE CASCADE,
  frequency TEXT NOT NULL DEFAULT 'weekly' CHECK (frequency IN ('weekly', 'twice_weekly', 'disabled')),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE reminder_settings ADD COLUMN IF NOT EXISTS last_sent_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS meetings_department_idx ON meetings(department_id, starts_at);
CREATE INDEX IF NOT EXISTS tasks_assigned_idx ON tasks(assigned_to, status, due_date);
CREATE INDEX IF NOT EXISTS agenda_meeting_idx ON agenda_items(meeting_id, position);

INSERT INTO departments (name, color) VALUES
  ('Lengua castellana', 'coral'),
  ('Ciencias', 'blue'),
  ('Orientación', 'gold')
ON CONFLICT (name) DO NOTHING;
