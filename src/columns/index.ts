import { type SQL, sql } from 'drizzle-orm';
import { boolean, check, type PgColumn, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

/**
 * The primary key of an entity: a UUIDv7, made by the database.
 *
 * @returns The `id` column.
 */
export function id() {
  return uuid('id').primaryKey().default(sql`uuidv7()`);
}

/**
 * A moment, with its time zone.
 *
 * @typeParam Name - The column's SQL name.
 * @param name - The column's SQL name.
 * @returns The column.
 */
export function moment<Name extends string>(name: Name) {
  return timestamp(name, { withTimezone: true });
}

/**
 * When a row was made, and when it last changed. Spread into a mutable table's columns.
 *
 * @returns `createdAt` and `updatedAt`.
 */
export function timestamps() {
  return {
    createdAt: moment('created_at').notNull().defaultNow(),
    updatedAt: moment('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  };
}

/**
 * The column that keeps a table to one row. It is always true and unique, and an upsert targets it.
 *
 * @returns The `singleton` column. The table also needs `singletonRules`.
 */
export function singleton() {
  return boolean('singleton').notNull().default(true);
}

/**
 * The unique index and the check that make `singleton` work.
 *
 * @param table - The table's SQL name.
 * @param column - Its `singleton` column.
 * @returns Both, to spread into the table's extras.
 */
export function singletonRules(table: string, column: PgColumn) {
  const isTrue: SQL = sql`${column}`;
  return [uniqueIndex(`uq_${table}_singleton`).on(column), check(`ck_${table}_singleton`, isTrue)];
}
