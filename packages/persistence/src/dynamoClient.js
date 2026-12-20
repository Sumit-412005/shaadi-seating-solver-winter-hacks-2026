import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

/**
 * Create the DynamoDB document client. Region and credentials come from the SDK's default chain (in AWS,
 * the execution role of the Lambda function); nothing is read from or written to the repository.
 *
 * @param {import('@aws-sdk/client-dynamodb').DynamoDBClientConfig} [config]  Overrides for tests and
 *   DynamoDB Local, such as `endpoint`.
 * @returns {DynamoDBDocumentClient}
 */
export function createDocumentClient(config = {}) {
  return DynamoDBDocumentClient.from(new DynamoDBClient(config), { marshallOptions: { removeUndefinedValues: true } });
}
