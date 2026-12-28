import { searchMessageSchema, type SearchMessage, type SearchOutcome } from './types';

/** Where search jobs are sent. Production uses a Cloudflare Queue; dev and tests run them inline. */
export interface SearchQueue {
  enqueue(message: SearchMessage, options?: { delaySeconds?: number }): Promise<void>;
}

export type SearchHandler = (message: SearchMessage) => Promise<SearchOutcome>;

/**
 * Runs jobs in the same process, in the background of the request (waitUntil) or detached.
 * shortcut: not durable and bounded by the request's background time. Bind a real Cloudflare Queue
 * (see cloudflareSearchQueue and handleSearchBatch) before launch, in Task 18.
 */
export class InlineSearchQueue implements SearchQueue {
  constructor(
    private readonly handler: SearchHandler,
    private readonly schedule: (work: Promise<unknown>) => void,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  ) {}

  async enqueue(message: SearchMessage, options: { delaySeconds?: number } = {}): Promise<void> {
    this.schedule(this.run(message, options.delaySeconds ?? 0));
  }

  private async run(first: SearchMessage, firstDelaySeconds: number): Promise<void> {
    let message = first;
    let delay = firstDelaySeconds;
    for (let guard = 0; guard < 10; guard += 1) {
      if (delay > 0) await this.sleep(delay * 1000);
      let outcome: SearchOutcome;
      try {
        outcome = await this.handler(message);
      } catch (err) {
        console.error('search job crashed:', err instanceof Error ? err.name : 'unknown error');
        return;
      }
      if ('done' in outcome) return;
      message = { ...message, attempt: message.attempt + 1 };
      delay = outcome.delaySeconds;
    }
  }
}

/** Producer side of a Cloudflare Queue binding. */
export function cloudflareSearchQueue(binding: { send(body: unknown, options?: { delaySeconds?: number }): Promise<void> }): SearchQueue {
  return {
    async enqueue(message, options) {
      await binding.send(message, options?.delaySeconds ? { delaySeconds: options.delaySeconds } : undefined);
    },
  };
}

interface QueueMessage {
  body: unknown;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

/**
 * Consumer side of a Cloudflare Queue: one handler call per message.
 * Invalid messages are acknowledged (retrying cannot fix them). Unexpected crashes are retried;
 * the queue's max_retries then moves them to a dead-letter queue.
 */
export async function handleSearchBatch(batch: { messages: readonly QueueMessage[] }, handler: SearchHandler): Promise<void> {
  for (const item of batch.messages) {
    const parsed = searchMessageSchema.safeParse(item.body);
    if (!parsed.success) {
      console.error('dropping invalid search message');
      item.ack();
      continue;
    }
    try {
      const outcome = await handler(parsed.data);
      if ('done' in outcome) item.ack();
      else item.retry({ delaySeconds: outcome.delaySeconds });
    } catch (err) {
      console.error('search job crashed:', err instanceof Error ? err.name : 'unknown error');
      item.retry({ delaySeconds: 30 });
    }
  }
}
