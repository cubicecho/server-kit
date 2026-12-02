/**
 * A defaults group with an app's overrides on top. An override left `undefined` keeps the default, where a spread
 * would copy the `undefined` over it.
 *
 * @typeParam T - The settings group.
 * @param defaults - The group the kit owns.
 * @param overrides - What the app changes.
 * @returns Every setting, each one set.
 */
export function withDefaults<T extends object>(defaults: Readonly<T>, overrides: Partial<T>): T {
  const set = Object.entries(overrides).filter(([, value]) => value !== undefined);
  return { ...defaults, ...Object.fromEntries(set) };
}

/**
 * The hostname of a URL, lowercased and without IPv6 brackets, as `isPrivateHost` takes it.
 *
 * @param url - Any URL.
 * @returns The hostname, or null when the URL does not parse.
 */
export function hostnameOf(url: string): string | null {
  if (URL.canParse(url) === false) {
    return null;
  }
  return new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
}
