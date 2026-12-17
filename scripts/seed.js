#!/usr/bin/env node
'use strict';

/**
 * Runs all seeders in src/database/seeders (idempotent).
 *   node scripts/seed.js            permissions, roles, super admin and demo data
 *   node scripts/seed.js --base     permissions, roles and super admin only
 */
const { createSeeder } = require('../src/database/migrator');
const { sequelize } = require('../src/database/connection');

async function main() {
  const seeder = createSeeder();
  const baseOnly = process.argv.includes('--base');
  const pending = await seeder.pending();
  const names = pending.map((s) => s.name).filter((n) => !baseOnly || !n.includes('demo'));
  for (const name of names) {
    await seeder.up({ migrations: [name] });
    console.log(`Seeded: ${name}`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
