/**
 * Base class for structured domain errors.
 */
export class DomainError extends Error {
  /**
   * @param {string} message
   * @param {{ code?: string, statusCode?: number, details?: unknown }} [options]
   */
  constructor(message, { code = 'DOMAIN_ERROR', statusCode = 400, details = null } = {}) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

/**
 * Raised when request or snapshot data violates input validity rules (IV-01..IV-06).
 */
export class InputValidationError extends DomainError {
  /**
   * @param {string} message
   * @param {Array<object>|object|null} [details]
   */
  constructor(message, details = null) {
    super(message, { code: 'INPUT_INVALID', statusCode: 422, details });
  }
}

/**
 * Raised on optimistic lock mismatches, duplicate pairs, or invalid state conflicts.
 */
export class ConflictError extends DomainError {
  /**
   * @param {string} message
   * @param {{ code?: string, details?: unknown }} [options]
   */
  constructor(message, { code = 'VERSION_CONFLICT', details = null } = {}) {
    super(message, { code, statusCode: 409, details });
  }
}

/**
 * Raised when a referenced domain entity does not exist or is marked DELETING.
 */
export class NotFoundError extends DomainError {
  /**
   * @param {string} message
   * @param {unknown} [details]
   */
  constructor(message, details = null) {
    super(message, { code: 'NOT_FOUND', statusCode: 404, details });
  }
}

/**
 * Raised when a caller lacks ownership or permission for an event.
 */
export class AuthorizationError extends DomainError {
  /**
   * @param {string} message
   * @param {unknown} [details]
   */
  constructor(message, details = null) {
    super(message, { code: 'FORBIDDEN', statusCode: 403, details });
  }
}

/**
 * Raised when an internal invariant or postcondition fails (e.g., invalid solver output).
 */
export class InternalInvariantError extends DomainError {
  /**
   * @param {string} message
   * @param {unknown} [details]
   */
  constructor(message, details = null) {
    super(message, { code: 'INTERNAL_INVARIANT_ERROR', statusCode: 500, details });
  }
}
