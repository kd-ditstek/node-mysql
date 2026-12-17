#!/usr/bin/env node
'use strict';

/**
 * Database migrations.
 *   node scripts/migrate.js up            apply pending migrations (creates the database if missing)
 *   node scripts/migrate.js down [n]      revert the last n migrations (default 1)
 *   node scripts/migrate.js status        list executed / pending migrations
 *   node scripts/migrate.js reset         revert everything (refuses in production)
 */
const env = require('../src/config/env');
const { createMigrator, ensureDatabase } = require('../src/database/migrator');
const { sequelize } = require('../src/database/connection');

async function main() {
  const [command = 'up', arg] = process.argv.slice(2);
  if (command === 'up') await ensureDatabase();
  const migrator = createMigrator();

  switch (command) {
    case 'up': {
      const done = await migrator.up();
      console.log(done.length ? `Applied: ${done.map((m) => m.name).join(', ')}` : 'Database is up to date');
      break;
    }
    case 'down': {
      const done = await migrator.down({ step: Number(arg) || 1 });
      console.log(`Reverted: ${done.map((m) => m.name).join(', ') || 'nothing'}`);
      break;
    }
    case 'reset': {
      if (env.isProduction) throw new Error('Refusing to reset a production database');
      await migrator.down({ to: 0 });
      console.log('All migrations reverted');
      break;
    }
    case 'status': {
      const executed = await migrator.executed();
      const pending = await migrator.pending();
      executed.forEach((m) => console.log(`  [x] ${m.name}`));
      pending.forEach((m) => console.log(`  [ ] ${m.name}`));
      break;
    }
    default:
      throw new Error(`Unknown command: ${command}`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
