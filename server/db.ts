import pg from 'pg';
import { requireEnv } from './env';

export const pool = new pg.Pool({
  host: process.env.POSTGRES_HOST || 'db',
  port: Number(process.env.POSTGRES_PORT || 5432),
  user: process.env.POSTGRES_USER || 'edu',
  password: requireEnv('POSTGRES_PASSWORD'),
  database: process.env.POSTGRES_DB || 'education',
  max: 10,
});

/** Schema ist idempotent — jede Änderung als add column if not exists ergänzen. */
export async function initDb(): Promise<void> {
  await pool.query(`
    create table if not exists users (
      id serial primary key,
      email text not null unique,
      name text not null,
      password_hash text not null,
      role text not null default 'user',
      token_version integer not null default 0,
      created_at timestamptz not null default now()
    );

    create table if not exists password_resets (
      id serial primary key,
      user_id integer not null references users(id) on delete cascade,
      token_hash text not null,
      expires_at timestamptz not null,
      used_at timestamptz
    );

    create table if not exists nodes (
      id uuid primary key,
      parent_id uuid references nodes(id) on delete set null,
      name text not null,
      kind text not null check (kind in ('folder','file')),
      storage_path text not null,
      mime text,
      size bigint not null default 0,
      version integer not null default 1,
      owner_id integer not null references users(id) on delete cascade,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      trashed_at timestamptz,
      trashed_from uuid,
      position integer not null default 0
    );

    create index if not exists nodes_parent_idx on nodes(parent_id) where trashed_at is null;
    create index if not exists nodes_owner_idx on nodes(owner_id);

    create table if not exists shares (
      id serial primary key,
      node_id uuid not null references nodes(id) on delete cascade,
      user_id integer not null references users(id) on delete cascade,
      permission text not null check (permission in ('view','edit')),
      created_at timestamptz not null default now(),
      unique (node_id, user_id)
    );

    create table if not exists file_versions (
      id serial primary key,
      node_id uuid not null references nodes(id) on delete cascade,
      version integer not null,
      storage_path text not null,
      size bigint not null default 0,
      created_by integer references users(id) on delete set null,
      created_at timestamptz not null default now()
    );

    create table if not exists upload_sessions (
      id uuid primary key,
      user_id integer not null references users(id) on delete cascade,
      parent_id uuid references nodes(id) on delete set null,
      name text not null,
      mime text,
      size bigint not null default 0,
      chunks integer not null default 0,
      created_at timestamptz not null default now()
    );

    create table if not exists node_texts (
      node_id uuid primary key references nodes(id) on delete cascade,
      version integer not null default 0,
      content text not null default '',
      tsv tsvector,
      updated_at timestamptz not null default now()
    );
    create index if not exists node_texts_tsv_idx on node_texts using gin(tsv);

    create table if not exists office_sessions (
      node_id uuid primary key references nodes(id) on delete cascade,
      doc_key text not null,
      updated_at timestamptz not null default now()
    );
    alter table office_sessions add column if not exists last_saved_at timestamptz;
    alter table office_sessions add column if not exists last_status integer;

    /* --- Kalender: Termine, Prüfungen und Berichtsheft-Abgaben je Nutzer --- */
    alter table users add column if not exists ical_token text;
    create unique index if not exists users_ical_token_idx on users(ical_token);

    create table if not exists termine (
      id uuid primary key,
      user_id integer not null references users(id) on delete cascade,
      titel text not null,
      art text not null default 'termin' check (art in ('termin','pruefung','berichtsheft','stunde')),
      fach text,
      ort text,
      notiz text,
      start timestamptz not null,
      ende timestamptz,
      ganztaegig boolean not null default false,
      quelle text not null default 'manuell',
      created_at timestamptz not null default now()
    );
    create index if not exists termine_user_start_idx on termine(user_id, start);

    /* --- WebUntis-Zugang je Nutzer: Schule, Konto, verschlüsseltes Passwort --- */
    create table if not exists untis_zugaenge (
      user_id integer primary key references users(id) on delete cascade,
      server text not null,
      schule text not null,
      schulname text,
      benutzer text not null,
      passwort text not null,
      person_id integer,
      person_typ integer not null default 5,
      klasse_id integer,
      klasse_name text,
      status text not null default 'ok',
      letzter_fehler text,
      geprueft_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );

    /* --- Noten: Schuljahr → Fach → Einzelnote, System je Schuljahr --- */
    create table if not exists schuljahre (
      id serial primary key,
      user_id integer not null references users(id) on delete cascade,
      name text not null,
      system text not null default 'noten' check (system in ('noten','punkte')),
      von date,
      bis date,
      created_at timestamptz not null default now()
    );
    create index if not exists schuljahre_user_idx on schuljahre(user_id);

    create table if not exists faecher (
      id serial primary key,
      schuljahr_id integer not null references schuljahre(id) on delete cascade,
      name text not null,
      position integer not null default 0
    );

    create table if not exists noten (
      id serial primary key,
      fach_id integer not null references faecher(id) on delete cascade,
      titel text not null,
      art text not null default 'sonstig',
      wert numeric(5,2) not null,
      gewicht numeric(4,2) not null default 1,
      datum date,
      notiz text,
      created_at timestamptz not null default now()
    );
    create index if not exists noten_fach_idx on noten(fach_id);

    /* --- Chat: direkt oder Gruppe, Nachrichten mit Dateiverweis --- */
    create table if not exists chats (
      id uuid primary key,
      art text not null default 'direkt' check (art in ('direkt','gruppe')),
      titel text,
      created_by integer not null references users(id) on delete cascade,
      created_at timestamptz not null default now()
    );

    create table if not exists chat_mitglieder (
      chat_id uuid not null references chats(id) on delete cascade,
      user_id integer not null references users(id) on delete cascade,
      last_read_at timestamptz not null default now(),
      primary key (chat_id, user_id)
    );

    create table if not exists chat_nachrichten (
      id uuid primary key,
      chat_id uuid not null references chats(id) on delete cascade,
      user_id integer not null references users(id) on delete cascade,
      text text not null default '',
      node_id uuid references nodes(id) on delete set null,
      created_at timestamptz not null default now()
    );
    create index if not exists chat_nachrichten_chat_idx on chat_nachrichten(chat_id, created_at);

    /* --- Sammelablage: fester Ordner je Nutzer --- */
    alter table nodes add column if not exists special text;
    create unique index if not exists nodes_special_idx on nodes(owner_id, special) where special is not null;

    /* --- Noten: Prüfungstypen je Schuljahr mit fester Gewichtung --- */
    create table if not exists pruefungstypen (
      id serial primary key,
      schuljahr_id integer not null references schuljahre(id) on delete cascade,
      name text not null,
      gewicht numeric(4,2) not null default 1,
      position integer not null default 0,
      unique (schuljahr_id, name)
    );
    create index if not exists pruefungstypen_jahr_idx on pruefungstypen(schuljahr_id);

    /* --- Ein Fach hat oft zwei Lehrkräfte, jede mit eigenen Prüfungen --- */
    create table if not exists fach_lehrer (
      id serial primary key,
      fach_id integer not null references faecher(id) on delete cascade,
      name text not null,
      position integer not null default 0
    );
    create index if not exists fach_lehrer_fach_idx on fach_lehrer(fach_id);

    /* --- Welche Prüfungstypen in einem Fach gelten (leer = alle des Schuljahrs) --- */
    create table if not exists fach_typen (
      fach_id integer not null references faecher(id) on delete cascade,
      typ_id integer not null references pruefungstypen(id) on delete cascade,
      primary key (fach_id, typ_id)
    );

    /* --- PDF-Anmerkungen als eigene Ebene: bleiben bearbeitbar, PDF bleibt unberührt --- */
    create table if not exists pdf_anmerkungen (
      node_id uuid not null references nodes(id) on delete cascade,
      seite integer not null,
      daten jsonb not null,
      updated_by integer references users(id) on delete set null,
      updated_at timestamptz not null default now(),
      primary key (node_id, seite)
    );

    /*
     * Dasselbe für Dateien im Sync-Ordner: die liegen auf dem NAS, nicht in der
     * Ablage, haben also keine Knoten-Kennung. Der Schlüssel ist der Pfad
     * innerhalb des Sync-Ordners — die Originaldatei bleibt unverändert,
     * Anmerkungen liegen daneben in der Datenbank.
     */
    create table if not exists pdf_anmerkungen_nas (
      pfad text not null,
      seite integer not null,
      daten jsonb not null,
      updated_by integer references users(id) on delete set null,
      updated_at timestamptz not null default now(),
      primary key (pfad, seite)
    );
  `);
}
