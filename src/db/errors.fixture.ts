/**
 * An error as a driver throws one, with its code.
 *
 * @param code - A SQLSTATE such as `57P03`, or a Node code such as `ECONNREFUSED`.
 * @returns The error, its message the code.
 */
export function coded(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code });
}
