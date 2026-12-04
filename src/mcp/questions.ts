import { randomUUID } from 'node:crypto';

/**
 * Reads a client's answer, by the one method of a zod schema used here: the MCP SDK's `ElicitResultSchema` has it, so
 * the kit needs no SDK.
 *
 * @typeParam Answer - What an answer parses to.
 */
export interface AnswerParser<Answer> {
  safeParse: (value: unknown) => { success: true; data: Answer } | { success: false };
}

/**
 * Puts a question to the client on an open request's stream, as `elicitation/create` with the given id.
 *
 * @typeParam Question - What a question holds: the SDK's `ElicitRequest['params']`.
 */
export type SendQuestion<Question> = (id: string, question: Question) => void;

/** What `McpQuestions` reads answers with. */
export interface McpQuestionsOptions<Answer> {
  /** Parses a client's result: the SDK's `ElicitResultSchema`. */
  answer: AnswerParser<Answer>;
  /** The answer for a question nobody answered, or answered with an error or a malformed result: `{ action: 'decline' }`. */
  declined: Answer;
}

/** A question waiting for a client's answer. */
interface Waiting<Question, Answer> {
  askerId: string;
  scope: string;
  question: Question;
  finish: (answer: Answer) => void;
}

/**
 * The questions a stateless MCP door's work is waiting on. With no session, a client's answer arrives as a POST of its
 * own, and is matched here by the question's id, within the scope it was asked in.
 *
 * @typeParam Question - What a question holds: the SDK's `ElicitRequest['params']`.
 * @typeParam Answer - What an answer holds: the SDK's `ElicitResult`.
 */
export class McpQuestions<Question, Answer> {
  private readonly questions = new Map<string, Waiting<Question, Answer>>();
  private readonly followers = new Map<string, SendQuestion<Question>>();
  private readonly parser: AnswerParser<Answer>;
  private readonly declined: Answer;

  /**
   * Builds an empty set of questions.
   *
   * @param options - How an answer is read, and what a decline is.
   */
  constructor({ answer, declined }: McpQuestionsOptions<Answer>) {
    this.parser = answer;
    this.declined = declined;
  }

  /**
   * Puts a question to whoever follows the asker, now or once one does.
   *
   * @param askerId - What is asking: a run, a call.
   * @param scope - Who may answer: an answer from another scope is not taken.
   * @param question - The question.
   * @param signal - Aborted when the answer is no longer wanted.
   * @returns The answer, or the decline once the signal aborts.
   */
  ask(askerId: string, scope: string, question: Question, signal: AbortSignal): Promise<Answer> {
    if (signal.aborted) {
      return Promise.resolve(this.declined);
    }
    const id = randomUUID();
    return new Promise((resolve) => {
      const onAbort = () => finish(this.declined);
      const finish = (answer: Answer) => {
        this.questions.delete(id);
        signal.removeEventListener('abort', onAbort);
        resolve(answer);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.questions.set(id, { askerId, scope, question, finish });
      this.followers.get(askerId)?.(id, question);
    });
  }

  /**
   * Makes an open request the one an asker's questions go out on, and sends those already waiting.
   *
   * @param askerId - What is asking.
   * @param send - Puts a question on the request's stream.
   * @param signal - Aborted when the request ends.
   */
  follow(askerId: string, send: SendQuestion<Question>, signal: AbortSignal): void {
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
    for (const [id, waiting] of this.questions) {
      if (waiting.askerId === askerId) {
        send(id, waiting.question);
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
   * @param message - The request's body: see `isJsonRpcResponse`.
   * @returns true when it was the answer to a question of that scope. An error or a malformed result declines.
   */
  answer(scope: string, message: { id?: unknown; result?: unknown }): boolean {
    const waiting = typeof message.id === 'string' ? this.questions.get(message.id) : undefined;
    if (waiting === undefined || waiting.scope !== scope) {
      return false;
    }
    const parsed = this.parser.safeParse(message.result);
    waiting.finish(parsed.success ? parsed.data : this.declined);
    return true;
  }
}
