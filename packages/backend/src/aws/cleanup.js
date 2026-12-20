import { createAwsEventCleanup } from './app.js';

/** Lambda handler of `CleanupEventFunction`, which deletes the records of an event in the background. */
export const handler = createAwsEventCleanup(process.env);
