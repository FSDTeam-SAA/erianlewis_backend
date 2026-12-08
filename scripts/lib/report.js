// Shared helpers for the read-only report scripts.
// They only run find/count queries: no document is ever changed.
import 'dotenv/config';
import mongoose from 'mongoose';
import { pathToFileURL } from 'url';

// Shows where the report reads from, without the password.
export const describeUri = (uri) => {
  try {
    const url = new URL(uri);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return '(unreadable MONGO_URI)';
  }
};

export const isMainModule = (metaUrl) =>
  !!process.argv[1] && metaUrl === pathToFileURL(process.argv[1]).href;

const csvCell = (value) => {
  const text = value == null ? '' : value instanceof Date ? value.toISOString() : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const toCsv = (rows, columns) =>
  [columns.join(','), ...rows.map((row) => columns.map((c) => csvCell(row[c])).join(','))].join('\n');

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

// true when the URI points at this machine.
export const isLocalUri = (uri) => {
  try {
    return new URL(uri).host.split(',').every((h) => LOCAL_HOSTS.includes(h.replace(/:\d+$/, '')));
  } catch {
    return false;
  }
};

// Connects (read-only use), runs the report and prints it as a table, JSON or CSV.
//   node scripts/<report>.js [--json | --csv] [--allow-remote]
// A non-local database (e.g. production) is only read with --allow-remote.
export const runReport = async ({ title, build, columns }) => {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    console.error('MONGO_URI is not set');
    process.exit(1);
  }
  if (!isLocalUri(uri) && !process.argv.includes('--allow-remote')) {
    console.error(
      `Refusing to read a remote database (${describeUri(uri)}).\n` +
      'Run again with --allow-remote if this is intended. The report only reads data.',
    );
    process.exit(1);
  }
  const format = process.argv.includes('--json') ? 'json' : process.argv.includes('--csv') ? 'csv' : 'table';

  await mongoose.connect(uri);
  try {
    const rows = await build(mongoose.connection.db);
    if (format === 'json') {
      console.log(JSON.stringify({ title, count: rows.length, rows }, null, 2));
    } else if (format === 'csv') {
      console.log(toCsv(rows, columns));
    } else {
      console.error(`${title}\nDatabase: ${describeUri(uri)}\nCount: ${rows.length}\n`);
      if (rows.length) console.table(rows.map((r) => Object.fromEntries(columns.map((c) => [c, r[c] ?? '']))));
    }
  } finally {
    await mongoose.disconnect();
  }
};
