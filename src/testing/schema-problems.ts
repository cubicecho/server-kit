import { is, SQL } from 'drizzle-orm';
import { getTableConfig, PgDialect, PgTable } from 'drizzle-orm/pg-core';

/** What an id column's default is. */
const UUID_V7_DEFAULT = 'uuidv7()';
/** The fewest columns a join table's key can have: one for each end. */
const JOIN_KEY_COLUMNS = 2;

/**
 * Tables the id rule does not apply to. Each key is a table's SQL name, with its schema in front for one outside the
 * default schema (`legacy.users`), and each value the reason.
 */
export interface SchemaExceptions {
  /** Derived data: written by code or triggers from other tables, never referenced, and not in the GraphQL schema. */
  derived?: Readonly<Record<string, string>>;
  /** Tables that keep a text id from before ids were UUIDv7. A new table is never one. */
  legacyIds?: Readonly<Record<string, string>>;
}

type TableConfig = ReturnType<typeof getTableConfig>;
type Column = TableConfig['columns'][number];

const dialect = new PgDialect();
/** The schema a table is in when Drizzle names none. */
const DEFAULT_SCHEMA = 'public';

/**
 * Names a table as the checks key it: its SQL name, behind its schema when that is not the default.
 *
 * @param config - The table.
 * @returns `users` for a table in the default schema, `legacy.users` for one in `pgSchema('legacy')`.
 */
function tableName({ schema, name }: Pick<TableConfig, 'schema' | 'name'>): string {
  const isDefault = schema === undefined || schema === DEFAULT_SCHEMA;
  return isDefault ? name : `${schema}.${name}`;
}

/**
 * Finds what breaks the table conventions.
 *
 * @param schema - A module of Drizzle tables. Its other exports are ignored.
 * @param [exceptions] - Tables the id rule does not apply to.
 * @returns Each table's problems by SQL name, with its schema in front outside the default one (`legacy.users`),
 *   empty when it has none, and those of the exceptions under `exceptions`.
 */
export function schemaProblems(
  schema: Record<string, unknown>,
  { derived = {}, legacyIds = {} }: SchemaExceptions = {},
): { tables: Map<string, string[]>; exceptions: string[] } {
  const configs = Object.values(schema).flatMap((value) => (is(value, PgTable) ? [getTableConfig(value)] : []));
  const excused = new Set([...Object.keys(derived), ...Object.keys(legacyIds)]);
  const tables = new Map(
    configs.map((config) => {
      const needsId = isJoinTable(config) === false && excused.has(tableName(config)) === false;
      const problems = [...(needsId ? idProblems(config) : []), ...timeZoneProblems(config), ...indexProblems(config)];
      return [tableName(config), problems];
    }),
  );
  return { tables, exceptions: exceptionProblems(configs, derived, legacyIds) };
}

/**
 * Whether a table only links others: its primary key is its foreign keys.
 *
 * @param config - The table.
 * @returns true for a join table.
 */
function isJoinTable(config: TableConfig): boolean {
  const keyColumns = config.primaryKeys.at(0)?.columns ?? [];
  const references = foreignKeyColumns(config).flat();
  return keyColumns.length >= JOIN_KEY_COLUMNS && keyColumns.every((column) => references.includes(column.name));
}

/**
 * Lists the columns of each foreign key.
 *
 * @param config - The table.
 * @returns One list of column names per key.
 */
function foreignKeyColumns(config: TableConfig): string[][] {
  return config.foreignKeys.map((key) => key.reference().columns.map((column) => column.name));
}

/**
 * Renders a column's database default.
 *
 * @param column - The column.
 * @returns Its SQL, or undefined when it has none or it is a plain value.
 */
function defaultSql(column: Column): string | undefined {
  return is(column.default, SQL) ? dialect.sqlToQuery(column.default).sql : undefined;
}

/**
 * Checks a table's id.
 *
 * @param config - A table that needs one.
 * @returns What is wrong with it.
 */
function idProblems(config: TableConfig): string[] {
  const id = config.columns.find((column) => column.name === 'id');
  if (id === undefined) {
    return ['has no id column'];
  }
  const problems: string[] = [];
  if (id.primary === false) {
    problems.push('its id is not the primary key');
  }
  if (id.getSQLType() !== 'uuid') {
    problems.push(`its id is ${id.getSQLType()}, not uuid`);
  }
  if (defaultSql(id) !== UUID_V7_DEFAULT) {
    problems.push(`its id defaults to ${defaultSql(id) ?? 'nothing'}, not ${UUID_V7_DEFAULT}`);
  }
  return problems;
}

/**
 * Checks that every timestamp has a time zone.
 *
 * @param config - The table.
 * @returns One problem per column without.
 */
function timeZoneProblems(config: TableConfig): string[] {
  return config.columns
    .filter((column) => {
      const type = column.getSQLType();
      return type.startsWith('timestamp') && type.endsWith('with time zone') === false;
    })
    .map((column) => `${column.name} has no time zone`);
}

/**
 * Lists the columns a lookup can use an index for: those that come first in one.
 *
 * @param config - The table.
 * @returns Column names. A partial index does not count, since it misses rows.
 */
function leadingColumns(config: TableConfig): Set<string | undefined> {
  const wholeIndexes = config.indexes.filter((index) => index.config.where === undefined);
  return new Set([
    ...wholeIndexes.map((index) => {
      const [first] = index.config.columns;
      // An index on an expression has no column name.
      return first !== undefined && 'name' in first ? first.name : undefined;
    }),
    ...config.primaryKeys.map((key) => key.columns.at(0)?.name),
    ...config.uniqueConstraints.map((constraint) => constraint.columns.at(0)?.name),
    ...config.columns.filter((column) => column.primary || column.isUnique).map((column) => column.name),
  ]);
}

/**
 * Checks that every foreign key is indexed.
 *
 * @param config - The table.
 * @returns One problem per key without.
 */
function indexProblems(config: TableConfig): string[] {
  const indexed = leadingColumns(config);
  return foreignKeyColumns(config)
    .map(([first]) => first)
    .filter((column) => indexed.has(column) === false)
    .map((column) => `${column} is a foreign key with no index`);
}

/**
 * Checks the exceptions themselves, so a list does not outlive its reason.
 *
 * @param configs - Every table.
 * @param derived - The derived tables.
 * @param legacyIds - The tables that keep an old id.
 * @returns What is wrong with them.
 */
function exceptionProblems(
  configs: TableConfig[],
  derived: Readonly<Record<string, string>>,
  legacyIds: Readonly<Record<string, string>>,
): string[] {
  const byName = new Map(configs.map((config) => [tableName(config), config]));
  const referenced = new Set(
    configs.flatMap((config) =>
      config.foreignKeys.map((key) => tableName(getTableConfig(key.reference().foreignTable))),
    ),
  );
  const derivedProblems = Object.keys(derived).flatMap((name) => {
    const config = byName.get(name);
    if (config === undefined) {
      return [`${name} is listed as derived and does not exist`];
    }
    const hasId = config.columns.some((column) => column.name === 'id');
    return [
      ...(hasId ? [`${name} is listed as derived and has an id`] : []),
      ...(referenced.has(name) ? [`${name} is listed as derived and is referenced`] : []),
    ];
  });
  const legacyProblems = Object.keys(legacyIds).flatMap((name) => {
    const config = byName.get(name);
    if (config === undefined) {
      return [`${name} is listed with a legacy id and does not exist`];
    }
    return idProblems(config).length === 0 ? [`${name} is listed with a legacy id and has a UUIDv7 one`] : [];
  });
  return [...derivedProblems, ...legacyProblems];
}
