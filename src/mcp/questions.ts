import { randomUUID } from 'node:crypto';
import { type ElicitRequest, type ElicitResult, type JSONRPCResponse, specTypeSchemas } from '@cubicecho/mcp-host';

/** The answer to a question nobody answered, or answered with an error or a malformed result. */
const DECLINED: ElicitResult = { action: 'decline' };

/** A question a server puts to a client: `elicitation/create`'s params. */
export type Question = ElicitRequest['params'];

/** Puts a question to the client on an open request's stream, as `elicitation/create` with the given id. */
export type SendQuestion = (id: string, question: Question) => void;

/** A question waiting for a client's answer. */
interface Waiting {
  askerId: string;
  scope: string;
  question: Question;
  finish: (answer: ElicitResult) => void;
  /** Stops waiting, and rejects the question with why it could not be sent. */
  fail: (error: unknown) => void;
}

/**
 * The questions a stateless MCP door's work is waiting on. With no session, a client's answer arrives as a POST of its
 * own, and is matched here by the question's id, within the scope it was asked in.
 *
 * This is for 2025-era clients, which a server asks with `elicitation/create`. A 2026-07-28 client is asked in-band
 * instead: the tool returns `inputRequired(...)` and the client retries the call with its answers, so nothing waits
 * between requests and this class isn't needed for it.
 */
export class McpQuestions {
  private readonly questions = new Map<string, Waiting>();
  private readonly followers = new Map<string, SendQuestion>();

  /**
   * Puts a question to whoever follows the asker, now or once one does.
   *
   * @param askerId - What is asking: a run, a call.
   * @param scope - Who may answer: an answer from another scope is not taken.
   * @param question - The question.
   * @param signal - Aborted when the answer is no longer wanted.
   * @returns The answer, or a decline once the signal aborts.
   * @throws What sending it threw, once it is no longer waiting.
   */
  ask(askerId: string, scope: string, question: Question, signal: AbortSignal): Promise<ElicitResult> {
    if (signal.aborted) {
      return Promise.resolve(DECLINED);
    }
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const onAbort = () => finish(DECLINED);
      const forget = () => {
        this.questions.delete(id);
        signal.removeEventListener('abort', onAbort);
      };
      const finish = (answer: ElicitResult) => {
        forget();
        resolve(answer);
      };
      const fail = (error: unknown) => {
        forget();
        reject(error);
      };
      const waiting: Waiting = { askerId, scope, question, finish, fail };
      signal.addEventListener('abort', onAbort, { once: true });
      this.questions.set(id, waiting);
      const send = this.followers.get(askerId);
      if (send !== undefined) {
        deliver(send, id, waiting);
      }
    });
  }

  /**
   * Makes an open request the one an asker's questions go out on, and sends those already waiting. A question it can't
   * send is rejected, with what `send` threw.
   *
   * @param askerId - What is asking.
   * @param send - Puts a question on the request's stream.
   * @param signal - Aborted when the request ends.
   */
  follow(askerId: string, send: SendQuestion, signal: AbortSignal): void {
    if (signal.aborted) {
      return;
    }
    this.followers.set(askerId, send);
    signal.addEventListener(
      'abort',
      () => {
        if (this.followers.get(askerId) === send) {
          this.followers.delete(askerId);
        }
      },
      { once: true },
    );
    // A copy, since a question that fails to send leaves the map.
    for (const [id, waiting] of [...this.questions]) {
      if (waiting.askerId === askerId) {
        deliver(send, id, waiting);
      }
    }
  }

  /**
   * Whether an asker is waiting for an answer.
   *
   * @param askerId - What is asking.
   * @returns true while one of its questions is open.
   */
  isAsking(askerId: string): boolean {
    return [...this.questions.values()].some((waiting) => waiting.askerId === askerId);
  }

  /**
   * Takes a client's JSON-RPC response, if it answers an open question.
   *
   * @param scope - The scope of the request it came with.
   * @param message - The request's body, once `isJsonRpcResponse` has said it is a response.
   * @returns true when it was the answer to a question of that scope. An error or a malformed result declines.
   */
  answer(scope: string, message: JSONRPCResponse): boolean {
    const waiting = typeof message.id === 'string' ? this.questions.get(message.id) : undefined;
    if (waiting === undefined || waiting.scope !== scope) {
      return false;
    }
    const checked = specTypeSchemas.ElicitResult['~standard'].validate(
      'result' in message ? message.result : undefined,
    );
    waiting.finish(checked.issues === undefined ? checked.value : DECLINED);
    return true;
  }
}

/**
 * Sends a question, and rejects it when that fails, so it does not wait for an answer that can never come.
 *
 * @param send - Puts a question on a request's stream.
 * @param id - The question's id.
 * @param waiting - The question.
 */
function deliver(send: SendQuestion, id: string, waiting: Waiting): void {
  try {
    send(id, waiting.question);
  } catch (error) {
    waiting.fail(error);
  }
}
