#!/usr/bin/env node
// Flag-migration guardrail (.claude/rules/migrations.md).
//
// A release must never switch a NEW feature flag on for a shop by itself, not
// even for the test shop. Flags are switched on after the deploy, from Platform
// admin. The deploy compares every shop's flags before and after the migrations
// and stops at step 9 if a new one is on, which leaves the new backend built but
// not running (it happened on 2026-12-23). This fails the PR instead.
//
// Fails on: a migration that writes to `shopfeatureoverride`, one that adds or
// sets a registry-backed `shop` column to on, and a new key in feature-keys.ts
// whose default is on. The rules live in tools/deploy/lib/flag-migrations.js,
// which the dry-run uses too, so both say the same thing.
//
// Run: node tools/check-flag-migrations.js   (self-test: --self-test)
"use strict";
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const { REGISTRY, MIGRATIONS, parseRegistry, findFlagWrites, newDefaultOnKeys } = require("./deploy/lib/flag-migrations.js");

const ROOT = path.join(__dirname, "..");

// Already applied in production, so they can never be edited.
const APPLIED = {
  "20260723130425_add_store_configuration_fields": "productImageZoomEnabled, a column older than the feature registry",
  "20260729100000_bill_of_materials": "autoDeductIngredientStock, a column older than the feature registry",
  "20270102100000_staff_roles_and_riders": "the override that stopped the 2026-12-23 deploy and led to this check",
};

// On by default since before this check. A new key always starts with default: false.
const DEFAULT_ON = ["auto_deduct_ingredient_stock", "product_image_zoom", "collection_menu", "nomod_payments"];

function check(registry, migrations) {
  const problems = [];
  for (const [name, sql] of Object.entries(migrations)) {
    if (Object.hasOwn(APPLIED, name)) continue;
    for (const p of findFlagWrites(sql, registry)) problems.push(`${MIGRATIONS}/${name}/migration.sql: ${p}`);
  }
  for (const k of newDefaultOnKeys(registry, DEFAULT_ON)) problems.push(`${REGISTRY}: new feature ${k} is on by default`);
  return problems;
}

function selfTest() {
  const reg = parseRegistry(`export const FEATURE_KEYS = {
    gizmo: { source: 'table', default: false, description: 'x' },
    zoom: { source: 'column', column: 'zoomEnabled', default: false, description: 'x' },
  } as const;`);
  assert.deepStrictEqual(Object.keys(reg), ["gizmo", "zoom"]);
  const bad = [
    "INSERT IGNORE INTO `shopfeatureoverride` (`shopId`,`featureKey`,`enabled`) VALUES (1,'gizmo',1);",
    "insert into shopfeatureoverride select id, 'gizmo', 1 from shop;",
    "REPLACE INTO shopfeatureoverride VALUES (1,'gizmo',1);",
    "UPDATE `shopfeatureoverride` SET enabled = 1;",
    "DELETE FROM shopfeatureoverride WHERE shopId = 1;",
    "ALTER TABLE `shop` ADD COLUMN `zoomEnabled` BOOLEAN NOT NULL DEFAULT true;",
    "ALTER TABLE shop ADD COLUMN a INT NULL, ADD COLUMN zoomEnabled TINYINT(1) NOT NULL DEFAULT 1;",
    "UPDATE `shop` SET `zoomEnabled` = true WHERE id = 1;",
    "UPDATE shop s SET s.name = 'a', s.zoomEnabled = 1;",
  ];
  const good = [
    "-- INSERT INTO shopfeatureoverride VALUES (1,'gizmo',1);\nSELECT 1;",
    "/* UPDATE shopfeatureoverride SET enabled = 1; */ SELECT 1;",
    "INSERT INTO `planfeature` (`planId`,`featureKey`,`entitled`) SELECT id, 'gizmo', 1 FROM plan;",
    "ALTER TABLE `shop` ADD COLUMN `zoomEnabled` BOOLEAN NOT NULL DEFAULT false;",
    "ALTER TABLE `shop` ADD COLUMN `other` BOOLEAN NOT NULL DEFAULT true;",
    "UPDATE shop SET zoomEnabled = 0;",
    "UPDATE shop SET name = 'x' WHERE zoomEnabled = 1;",
    "CREATE TABLE `shopfeatureoverride` (`shopId` INT);",
  ];
  for (const sql of bad) assert.strictEqual(check(reg, { m: sql }).length, 1, `missed: ${sql}`);
  for (const sql of good) assert.deepStrictEqual(check(reg, { m: sql }), [], `false alarm: ${sql}`);
  const on = parseRegistry("export const FEATURE_KEYS = { shiny: { source: 'table', default: true, description: 'x' } };");
  assert.strictEqual(check(on, {}).length, 1);
  assert.deepStrictEqual(check(on, { "20270102100000_staff_roles_and_riders": bad[0] }).length, 1, "the applied migration is exempt");
  console.log("check-flag-migrations self-test: OK");
}

if (process.argv.includes("--self-test")) {
  selfTest();
} else {
  const registry = parseRegistry(fs.readFileSync(path.join(ROOT, REGISTRY), "utf8"));
  // If the registry is ever restructured, fail rather than check nothing.
  const missing = DEFAULT_ON.filter((k) => !registry[k]?.default);
  if (missing.length) {
    console.error(`check-flag-migrations: could not read ${missing.join(", ")} in ${REGISTRY}. Update DEFAULT_ON or the parser.`);
    process.exit(1);
  }
  const migrations = {};
  for (const name of fs.readdirSync(path.join(ROOT, MIGRATIONS))) {
    const file = path.join(ROOT, MIGRATIONS, name, "migration.sql");
    if (fs.existsSync(file)) migrations[name] = fs.readFileSync(file, "utf8");
  }
  const problems = check(registry, migrations);
  if (problems.length) {
    console.error("A release may not switch a feature flag on by itself:\n");
    for (const p of problems) console.error(`  ${p}`);
    console.error("\nThe deploy would stop at step 9, half done. Ship the flag off and switch it on\nfrom Platform admin after the deploy, for the test shop too.");
    process.exit(1);
  }
  console.log(`check-flag-migrations: ${Object.keys(migrations).length} migrations and ${Object.keys(registry).length} features, none switched on by a release.`);
}
