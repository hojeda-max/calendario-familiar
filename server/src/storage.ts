// Almacenamiento de fotos. En producción: bucket privado compatible con S3 (Railway Buckets).
// Sin bucket configurado (desarrollo y pruebas) se guardan en PostgreSQL. Las fotos nunca tienen una
// URL pública: siempre las entrega el servidor a una sesión autorizada.
import { AwsClient } from 'aws4fetch';
import { q } from './db.js';

const env = (...names: string[]) => names.map((n) => process.env[n]).find((v) => v) ?? '';
const s3 = {
  endpoint: env('S3_ENDPOINT', 'ENDPOINT').replace(/\/$/, ''),
  bucket: env('S3_BUCKET', 'BUCKET'),
  accessKeyId: env('S3_ACCESS_KEY_ID', 'ACCESS_KEY_ID'),
  secretAccessKey: env('S3_SECRET_ACCESS_KEY', 'SECRET_ACCESS_KEY'),
  region: env('S3_REGION', 'REGION') || 'auto',
  pathStyle: env('S3_URL_STYLE') === 'path',
};
export const bucketConfigured = () => Boolean(s3.endpoint && s3.bucket && s3.accessKeyId && s3.secretAccessKey);
let client: AwsClient | null = null;
const aws = () => (client ??= new AwsClient({ accessKeyId: s3.accessKeyId, secretAccessKey: s3.secretAccessKey, region: s3.region, service: 's3' }));
function url(key: string) {
  const k = key.split('/').map(encodeURIComponent).join('/');
  if (s3.pathStyle) return `${s3.endpoint}/${s3.bucket}/${k}`;
  const u = new URL(s3.endpoint);
  return `${u.protocol}//${s3.bucket}.${u.host}/${k}`;
}

export async function putObject(key: string, data: Buffer, contentType: string) {
  if (!bucketConfigured()) {
    await q(`INSERT INTO photo_blobs (key, data, content_type) VALUES ($1,$2,$3) ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, content_type = EXCLUDED.content_type`, [key, data, contentType]);
    return;
  }
  const r = await aws().fetch(url(key), { method: 'PUT', body: new Uint8Array(data), headers: { 'content-type': contentType } });
  if (!r.ok) throw new Error(`No se pudo guardar la foto (${r.status})`);
}

export async function getObject(key: string): Promise<{ data: Buffer; contentType: string } | null> {
  if (!bucketConfigured()) {
    const { rows } = await q('SELECT data, content_type FROM photo_blobs WHERE key = $1', [key]);
    return rows[0] ? { data: rows[0].data, contentType: rows[0].content_type } : null;
  }
  const r = await aws().fetch(url(key));
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`No se pudo leer la foto (${r.status})`);
  return { data: Buffer.from(await r.arrayBuffer()), contentType: r.headers.get('content-type') ?? 'image/jpeg' };
}

export async function deleteObject(key: string) {
  if (!bucketConfigured()) {
    await q('DELETE FROM photo_blobs WHERE key = $1', [key]);
    return;
  }
  const r = await aws().fetch(url(key), { method: 'DELETE' });
  if (!r.ok && r.status !== 404) throw new Error(`No se pudo borrar la foto (${r.status})`);
}

/** Prueba de escritura, lectura y borrado en el almacenamiento (al arrancar). */
export let storageCheck: 'ok' | 'error' | 'pending' = 'pending';
export async function checkStorage() {
  const key = 'health/check';
  try {
    await putObject(key, Buffer.from('ok'), 'text/plain');
    const r = await getObject(key);
    if (r?.data.toString() !== 'ok') throw new Error('lectura distinta');
    await deleteObject(key);
    storageCheck = 'ok';
  } catch (e) {
    storageCheck = 'error';
    console.error('Almacenamiento de fotos con problemas:', (e as Error).message);
  }
}
