import { Logger } from '@aws-lambda-powertools/logger';
import { ConnectContactFlowEvent, Context } from 'aws-lambda';

export const logger = new Logger();

/** Keys whose value is a credential, wherever they appear in an event */
const CREDENTIAL_KEYS = new Set([
  'authorization',
  'cookie',
  'x-amz-security-token',
  'token',
  'id_token',
  'access_token',
  'refresh_token',
  'code',
]);

/**
 * Copy an event with every credential replaced, so it can be logged
 */
const redactEvent = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(redactEvent);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [
      key,
      CREDENTIAL_KEYS.has(key.toLowerCase()) && v != null
        ? '[REDACTED]'
        : redactEvent(v),
    ])
  );
};

/**
 * Call this method in your lambda handler to capture event details.
 * The event is logged only when POWERTOOLS_LOGGER_LOG_EVENT is on, without credentials.
 * @todo use logger.appendKeys to add attributes like ContactId
 */
export const logEvent = (event?: unknown, context?: Context) => {
  if (context) {
    logger.addContext(context);
  }
  if (event) {
    logger.logEventIfEnabled(redactEvent(event));
  }

  const ContactData = (event as ConnectContactFlowEvent)?.Details?.ContactData;
  if (ContactData) {
    const { InstanceARN, ContactId } = ContactData;
    logger.appendKeys({
      connectInstanceId: InstanceARN?.split('/').pop(),
      connectContactId: ContactId
    });
  }
};
