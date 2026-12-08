// Configuration for migrate-mongo (npm run migrate:status | migrate:up | migrate:down).
// Uses the same MONGO_URI as the app. The database name is taken from the URI path.
// See MIGRATIONS.md before running against any shared or production database.
import dotenv from 'dotenv';

dotenv.config();

if (!process.env.MONGO_URI) {
  throw new Error('MONGO_URI is not set. Add it to .env before running migrations.');
}

const config = {
  mongodb: {
    url: process.env.MONGO_URI,
    options: {},
  },
  migrationsDir: 'migrations',
  changelogCollectionName: 'migrations_changelog',
  lockCollectionName: 'migrations_lock',
  lockTtl: 0,
  migrationFileExtension: '.js',
  useFileHash: false,
  moduleSystem: 'esm',
};

export default config;
