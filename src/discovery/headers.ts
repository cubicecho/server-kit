/** A header a client is told to send, as the GraphQL services document describes one. A type, so it fits its open shape. */
export type AdvertisedHeader = {
  /** The header's name. */
  name: string;
  /** What goes in it, never the value itself. */
  description: string;
  /** Whether a call without it fails. */
  isRequired: boolean;
  /** Whether its value is a credential, kept out of logs and configs. */
  isSecret: boolean;
};

/**
 * The headers the document lists for an API that needs a credential.
 *
 * @param auth - What a client puts in `Authorization`, such as `Bearer <key>`, or undefined for an open API.
 * @returns The one required, secret `Authorization` header, or undefined when there is no `auth`.
 */
export function authHeaders(auth: string | undefined): AdvertisedHeader[] | undefined {
  return auth === undefined
    ? undefined
    : [{ name: 'Authorization', description: auth, isRequired: true, isSecret: true }];
}
