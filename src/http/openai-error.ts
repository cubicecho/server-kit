import { HttpStatus } from './status.ts';

/** OpenAI's error `type`: which side got it wrong, as OpenAI's SDKs read it. */
export const OpenAiErrorType = {
  /** The caller sent something wrong, or no valid key. */
  InvalidRequest: 'invalid_request_error',
  /** The caller's key is not accepted. */
  Authentication: 'authentication_error',
  /** The caller's key may not do this. */
  Permission: 'permission_error',
  /** The serving side failed. */
  Api: 'api_error',
} as const;
export type OpenAiErrorType = (typeof OpenAiErrorType)[keyof typeof OpenAiErrorType];

/** A failure answered in OpenAI's words: the status to send, and the envelope's `type` and `code`. */
export interface OpenAiFailure {
  status: HttpStatus;
  type: OpenAiErrorType;
  code: string;
}

/**
 * The failures every door that speaks OpenAI's API answers itself, before or instead of a provider. A server with
 * failures of its own spreads these into its own object.
 */
export const ModelFailure = {
  BadRequest: { status: HttpStatus.BadRequest, type: OpenAiErrorType.InvalidRequest, code: 'invalid_request' },
  Unauthenticated: { status: HttpStatus.Unauthorized, type: OpenAiErrorType.InvalidRequest, code: 'invalid_api_key' },
  PayloadTooLarge: {
    status: HttpStatus.PayloadTooLarge,
    type: OpenAiErrorType.InvalidRequest,
    code: 'request_too_large',
  },
  ModelNotFound: { status: HttpStatus.NotFound, type: OpenAiErrorType.InvalidRequest, code: 'model_not_found' },
  NotFound: { status: HttpStatus.NotFound, type: OpenAiErrorType.InvalidRequest, code: 'not_found' },
  UpstreamFailed: { status: HttpStatus.BadGateway, type: OpenAiErrorType.Api, code: 'upstream_failed' },
  Unavailable: { status: HttpStatus.ServiceUnavailable, type: OpenAiErrorType.Api, code: 'unavailable' },
  UpstreamTimeout: { status: HttpStatus.GatewayTimeout, type: OpenAiErrorType.Api, code: 'upstream_timeout' },
} as const satisfies Record<string, OpenAiFailure>;
export type ModelFailure = (typeof ModelFailure)[keyof typeof ModelFailure];

/** OpenAI's error envelope. */
export interface OpenAiErrorBody {
  error: { message: string; type: string; param: string | null; code: string };
}

/**
 * Builds OpenAI's error envelope, for a door that writes its own answer.
 *
 * @param failure - What went wrong. Its status is the caller's to send.
 * @param message - What the caller is told.
 * @param [param] - The request field it is about.
 * @returns The body.
 */
export function openAiErrorBody(failure: OpenAiFailure, message: string, param: string | null = null): OpenAiErrorBody {
  return { error: { message, type: failure.type, param, code: failure.code } };
}
