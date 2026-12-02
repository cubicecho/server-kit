import { DatabaseBootError } from '../db/errors.ts';

/** Why a process can't use the database. */
export const DatabaseLockErrorCode = {
  /** Another process holds the lock. */
  InUse: 'DATABASE_IN_USE',
  /** The connection that held the lock dropped, so the lock is gone. */
  Lost: 'DATABASE_LOCK_LOST',
} as const;
/** One of the values in `DatabaseLockErrorCode`. */
export type DatabaseLockErrorCode = (typeof DatabaseLockErrorCode)[keyof typeof DatabaseLockErrorCode];

/** A database lock that was refused or lost. Its message is written for whoever runs the server. */
export class DatabaseLockError extends DatabaseBootError {
  override name = 'DatabaseLockError';
  /** What went wrong. */
  readonly code: DatabaseLockErrorCode;

  /**
   * Makes the error.
   *
   * @param code - What went wrong.
   * @param message - What to do about it.
   */
  constructor(code: DatabaseLockErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}
