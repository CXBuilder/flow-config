/**
 * Waits out throttling in a function that CloudFormation calls.
 * Copied from `custom-resource/throttling` of CXBuilder's internal package @cxbuilder/construct-shared 0.6.0.
 *
 * Amazon Connect allows most calls twice a second for the whole account and Region, so every stack, script and
 * contact shares that. The SDK counts its retries and gives up within seconds; this waits as long as the function can.
 */
import { ConnectClient } from '@aws-sdk/client-connect';
import { Context } from 'aws-lambda';

/** The longest wait between two calls */
const MAX_WAIT_MS = 20_000;
/** Time kept for one more call, with the SDK's own retries, and the answer to CloudFormation */
const RESERVE_MS = 30_000;

const THROTTLED = [
  'ThrottlingException',
  'TooManyRequestsException',
  'Throttling',
  'RequestLimitExceeded',
];
/** Connect answers these with status 429 too, but they mean that a quota of resources is used up. Waiting frees none. */
const QUOTA_REACHED = [
  'LimitExceededException',
  'ServiceQuotaExceededException',
  'ResourceLimitExceededException',
];

// Set for each request; Lambda runs one request at a time in an instance. Without a deadline nothing waits.
let remainingMs = (): number => 0;

const isThrottled = (error: unknown): boolean => {
  const { name, $metadata } = error as {
    name: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    THROTTLED.includes(name) ||
    ($metadata?.httpStatusCode === 429 && !QUOTA_REACHED.includes(name))
  );
};

/**
 * Wraps the handler, so that calls know how long they can wait: until 30 seconds before the function's timeout
 */
export const withDeadline =
  <E, R>(handler: (event: E, context: Context) => Promise<R>) =>
  (event: E, context: Context): Promise<R> => {
    remainingMs = () => context.getRemainingTimeInMillis();
    return handler(event, context);
  };

/**
 * Makes every call of the client repeat while Connect throttles it. The wait doubles from about 1 to 20 seconds, with
 * jitter so that parallel stacks spread out. Throws the last error in time to report it. Needs {@link withDeadline}.
 */
export const patient = (client: ConnectClient): ConnectClient => {
  client.middlewareStack.add(
    (next, { commandName }) =>
      async (args) => {
        for (let attempt = 0; ; attempt++) {
          try {
            return await next(args);
          } catch (error) {
            const wait =
              Math.min(1000 * 2 ** attempt, MAX_WAIT_MS) *
              (0.5 + Math.random() / 2);
            if (!isThrottled(error) || remainingMs() < wait + RESERVE_MS) {
              throw error;
            }
            // Says what a slow deployment waits for
            console.warn(
              `${commandName} was throttled, trying again in ${(wait / 1000).toFixed(1)} s`
            );
            await new Promise((resolve) => setTimeout(resolve, wait));
          }
        }
      },
    { step: 'initialize' }
  );
  return client;
};
