import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('internal attachments: migration accepts PDF/JPEG/PNG without changing privacy or limits', async () => {
  const db = new PGlite();
  const migration = await readFile(new URL('../../supabase/migrations/20261204180000_internal_email_document_mime_types.sql', import.meta.url), 'utf8');
  try {
    await db.exec(`CREATE SCHEMA storage;
      CREATE TABLE storage.buckets(id text PRIMARY KEY, public boolean, file_size_limit bigint, allowed_mime_types text[]);`);
    await assert.rejects(db.exec(migration), /Required storage bucket contracts/);
    await db.exec(`INSERT INTO storage.buckets VALUES
      ('contracts', false, 10485760, ARRAY['application/pdf','text/plain']),
      ('other', false, 123, ARRAY['application/pdf']);`);
    await db.exec(migration);
    await db.exec(migration);
    const { rows } = await db.query("SELECT * FROM storage.buckets WHERE id='contracts'");
    assert.deepEqual(rows[0].allowed_mime_types, ['application/pdf','image/jpeg','image/png','text/plain']);
    assert.equal(rows[0].public, false);
    assert.equal(Number(rows[0].file_size_limit), 10485760);
    assert.deepEqual((await db.query("SELECT allowed_mime_types FROM storage.buckets WHERE id='other'")).rows[0].allowed_mime_types, ['application/pdf']);
    await db.exec("UPDATE storage.buckets SET allowed_mime_types=NULL WHERE id='contracts'");
    await db.exec(migration);
    assert.equal((await db.query("SELECT allowed_mime_types FROM storage.buckets WHERE id='contracts'")).rows[0].allowed_mime_types, null);
  } finally { await db.close(); }
});
