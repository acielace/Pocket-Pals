import { randomUUID } from "expo-crypto";
import * as SQLite from "expo-sqlite";

export type Species = "cat" | "dog";

/** One encounter — mirrors a row of the `entries` table, column for column. */
export interface Entry {
  id: string; // UUID made on this phone (never renumbered when accounts arrive)
  species: Species;
  photoUri: string; // "seed:cat-1" for test data, "file://..." for real photos
  takenAt: string; // when we met, ISO 8601 UTC, e.g. "2026-12-11T09:30:00.000Z"
  latitude: number | null; // filled in Step 4 (expo-location)
  longitude: number | null;
  accuracyM: number | null; // GPS accuracy in metres — helps the future map
  note: string | null; // optional free text, no required inputs by design
  createdAt: string; // row created on this phone
  updatedAt: string; // last local edit — sync compares this later
  deleted: boolean; // soft delete: hidden, not erased (so sync can propagate)
  syncedAt: string | null; // null = exists only on this phone so far
}

export interface CollectionStats {
  total: number;
  cats: number;
  dogs: number;
}

const DB_NAME = "pocketpals.db";

/**
 * Schema v1. Two future plans are already paid for here:
 * - Map milestone: latitude / longitude / accuracy_m exist from day one.
 * - Accounts milestone (register, login, friends): ids are UUIDs generated
 *   on the phone, every row carries created/updated timestamps, a soft-delete
 *   flag and a synced_at marker. That is exactly what a sync engine needs to
 *   attach local rows to an account and merge them with friends' data later —
 *   without rebuilding the table.
 */
const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS entries (
    id          TEXT PRIMARY KEY NOT NULL,
    species     TEXT NOT NULL,
    photo_uri   TEXT NOT NULL,
    taken_at    TEXT NOT NULL,
    latitude    REAL,
    longitude   REAL,
    accuracy_m  REAL,
    note        TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    deleted     INTEGER NOT NULL DEFAULT 0,
    synced_at   TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_entries_taken_at ON entries (taken_at);
`;

/** ISO timestamp for n hours ago — used by the demo data below. */
function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

/**
 * Four built-in test encounters (around Taipei) so the app visibly works
 * before the camera exists. Fixed ids keep them recognisable in logs.
 */
const SEED_ENTRIES: Entry[] = [
  {
    id: "seed-cat-1",
    species: "cat",
    photoUri: "seed:cat-1",
    takenAt: hoursAgo(3 * 24),
    latitude: 25.033,
    longitude: 121.5654,
    accuracyM: 8,
    note: "Fluffy orange tabby napping by the park gate.",
    createdAt: hoursAgo(3 * 24),
    updatedAt: hoursAgo(3 * 24),
    deleted: false,
    syncedAt: null,
  },
  {
    id: "seed-cat-2",
    species: "cat",
    photoUri: "seed:cat-2",
    takenAt: hoursAgo(2 * 24),
    latitude: 25.0417,
    longitude: 121.5545,
    accuracyM: 12,
    note: "Super friendly grey kitten weaving between market stalls.",
    createdAt: hoursAgo(2 * 24),
    updatedAt: hoursAgo(2 * 24),
    deleted: false,
    syncedAt: null,
  },
  {
    id: "seed-dog-1",
    species: "dog",
    photoUri: "seed:dog-1",
    takenAt: hoursAgo(26),
    latitude: 25.0368,
    longitude: 121.545,
    accuracyM: 10,
    note: "Golden retriever fully committed to a frisbee at the riverside.",
    createdAt: hoursAgo(26),
    updatedAt: hoursAgo(26),
    deleted: false,
    syncedAt: null,
  },
  {
    id: "seed-dog-2",
    species: "dog",
    photoUri: "seed:dog-2",
    takenAt: hoursAgo(5),
    latitude: 25.0169,
    longitude: 121.5649,
    accuracyM: 15,
    note: "Sleepy shiba sunbathing on the temple steps.",
    createdAt: hoursAgo(5),
    updatedAt: hoursAgo(5),
    deleted: false,
    syncedAt: null,
  },
];

const INSERT_SQL = `
  INSERT INTO entries (
    id, species, photo_uri, taken_at,
    latitude, longitude, accuracy_m,
    note, created_at, updated_at, deleted, synced_at
  ) VALUES (
    $id, $species, $photoUri, $takenAt,
    $latitude, $longitude, $accuracyM,
    $note, $createdAt, $updatedAt, $deleted, $syncedAt
  )
`;

function toRowParams(e: Entry): Record<string, string | number | null> {
  return {
    $id: e.id,
    $species: e.species,
    $photoUri: e.photoUri,
    $takenAt: e.takenAt,
    $latitude: e.latitude,
    $longitude: e.longitude,
    $accuracyM: e.accuracyM,
    $note: e.note,
    $createdAt: e.createdAt,
    $updatedAt: e.updatedAt,
    $deleted: e.deleted ? 1 : 0,
    $syncedAt: e.syncedAt,
  };
}

/**
 * The single database connection for the whole app.
 * `dbPromise` is remembered after the first call, so every screen awaits the
 * same already-initialised database instead of opening new ones.
 */
let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = openAndInit();
  }
  return dbPromise;
}

async function openAndInit(): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync(DB_NAME);
  await db.execAsync(SCHEMA_SQL);
  await seedIfEmpty(db);
  return db;
}

/** Fill the table with demo entries the very first time the app runs. */
async function seedIfEmpty(db: SQLite.SQLiteDatabase): Promise<void> {
  const row = await db.getFirstAsync<{ count: number }>(
    "SELECT COUNT(*) AS count FROM entries"
  );
  if ((row?.count ?? 0) > 0) return;
  for (const entry of SEED_ENTRIES) {
    await db.runAsync(INSERT_SQL, toRowParams(entry));
  }
}

/** Counts for the Stats screen. Soft-deleted rows are excluded. */
export async function getStats(): Promise<CollectionStats> {
  const db = await getDb();
  const row = await db.getFirstAsync<{
    total: number;
    cats: number;
    dogs: number;
  }>(`
    SELECT
      COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN species = 'cat' THEN 1 ELSE 0 END), 0) AS cats,
      COALESCE(SUM(CASE WHEN species = 'dog' THEN 1 ELSE 0 END), 0) AS dogs
    FROM entries
    WHERE deleted = 0
  `);
  return {
    total: row?.total ?? 0,
    cats: row?.cats ?? 0,
    dogs: row?.dogs ?? 0,
  };
}

/** Adds one new encounter — used by the camera screen (Step 3). */
export async function createEntry(entry: Entry): Promise<void> {
  const db = await getDb();
  await db.runAsync(INSERT_SQL, toRowParams(entry));
}

/** A raw SELECT * row — `deleted` and the snake_case columns come back as-is. */
interface EntryRow {
  id: string;
  species: string;
  photo_uri: string;
  taken_at: string;
  latitude: number | null;
  longitude: number | null;
  accuracy_m: number | null;
  note: string | null;
  created_at: string;
  updated_at: string;
  deleted: number;
  synced_at: string | null;
}

function rowToEntry(r: EntryRow): Entry {
  return {
    id: r.id,
    species: r.species === "dog" ? "dog" : "cat",
    photoUri: r.photo_uri,
    takenAt: r.taken_at,
    latitude: r.latitude,
    longitude: r.longitude,
    accuracyM: r.accuracy_m,
    note: r.note,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    deleted: r.deleted === 1,
    syncedAt: r.synced_at,
  };
}

/** Every live (non-deleted) encounter, newest first — the Collection gallery. */
export async function listEntries(): Promise<Entry[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<EntryRow>(
    "SELECT * FROM entries WHERE deleted = 0 ORDER BY taken_at DESC, created_at DESC"
  );
  return rows.map(rowToEntry);
}

/**
 * Soft-delete one encounter: the row STAYS in the table (hidden by
 * `deleted = 1`) so the future sync engine can propagate the removal —
 * rows are never hard-DELETEd from this app. Hiding the photo file is the
 * caller's job: photoStore.deletePhoto skips the bundled seed photos.
 */
export async function softDeleteEntry(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    "UPDATE entries SET deleted = 1, updated_at = $now WHERE id = $id",
    { $id: id, $now: new Date().toISOString() }
  );
}

/**
 * Edit one entry's species and/or note (Step 6 — the only user-editable
 * fields; photo, time and place are captured facts and never change).
 * The SET clause is built from whichever fields the caller passes, so an
 * emptied note really saves as NULL (a COALESCE would keep the old one).
 * `updated_at` is always refreshed so the future sync engine sees the edit.
 * Values are bound parameters — only fixed column names are interpolated.
 */
export async function updateEntry(
  id: string,
  patch: { species?: Species; note?: string | null }
): Promise<void> {
  const db = await getDb();
  const sets: string[] = [];
  const params: Record<string, string | null> = {
    $id: id,
    $updatedAt: new Date().toISOString(),
  };
  if (patch.species !== undefined) {
    sets.push("species = $species");
    params.$species = patch.species;
  }
  if (patch.note !== undefined) {
    sets.push("note = $note");
    params.$note = patch.note;
  }
  sets.push("updated_at = $updatedAt");
  await db.runAsync(
    `UPDATE entries SET ${sets.join(", ")} WHERE id = $id`,
    params
  );
}

/**
 * A globally unique id made on this phone — no server involved.
 * Step 3 uses this for every photo you take; when accounts arrive later,
 * these ids let entries upload and merge without clashing.
 */
export function newId(): string {
  return randomUUID();
}
