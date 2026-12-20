import { createAwsApi } from './app.js';

/** Lambda handler of `ApiFunction`: every request of the HTTP API. */
export const handler = createAwsApi(process.env);
