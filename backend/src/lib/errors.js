// One error type for everything the API reports on purpose.
// The error handler turns it into: { "error": { "code", "message", "details" } }

export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const errors = {
  validation: (details) => new AppError(422, 'VALIDATION_FAILED', 'Some fields are invalid.', details),
  badRequest: (message = 'Bad request.') => new AppError(400, 'BAD_REQUEST', message),
  unauthenticated: () => new AppError(401, 'UNAUTHENTICATED', 'Please log in.'),
  invalidCredentials: () => new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.'),
  forbidden: (message = 'You do not have permission to do this.') => new AppError(403, 'FORBIDDEN', message),
  csrf: () => new AppError(403, 'CSRF_TOKEN_INVALID', 'Missing or invalid CSRF token. Reload the page and try again.'),
  notFound: (what = 'Resource') => new AppError(404, 'NOT_FOUND', `${what} not found.`),
  conflict: (code, message) => new AppError(409, code, message),
  unsupportedMediaType: () => new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Requests must use Content-Type: application/json.'),
};
