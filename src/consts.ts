/** The first Postgres with `uuidv7()`, which ids default to. Boot refuses an older one. */
export const MIN_POSTGRES_MAJOR = 18;
/** The newest Postgres this package is tested on. Boot warns on a newer one. */
export const TESTED_POSTGRES_MAJOR = 18;

/** The Postgres error codes (SQLSTATE) the kit reads. */
export const SqlState = {
  /** The server is starting and refuses connections. */
  CannotConnectNow: '57P03',
  /** The database named in the URL does not exist. */
  InvalidCatalogName: '3D000',
  /** `create database` lost a race to another process. */
  DuplicateDatabase: '42P04',
  /** The user may not do what was asked, such as create a database. */
  InsufficientPrivilege: '42501',
  /** An insert hit a unique index. */
  UniqueViolation: '23505',
} as const;

export const MS_PER_SECOND = 1000;
export const SECONDS_PER_MINUTE = 60;
export const MS_PER_MINUTE = SECONDS_PER_MINUTE * MS_PER_SECOND;
export const SECONDS_PER_DAY = 86_400;
