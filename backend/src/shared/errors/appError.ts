export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const Errors = {
  unauthorized: (message = 'Authentication required.') =>
    new AppError(401, 'UNAUTHORIZED', message),
  forbidden: (message = 'You do not have permission to access this resource.') =>
    new AppError(403, 'FORBIDDEN', message),
  notFound: (message = 'Resource not found.') =>
    new AppError(404, 'NOT_FOUND', message),
  conflict: (code: string, message: string, details?: Record<string, unknown>) =>
    new AppError(409, code, message, details),
  badRequest: (code: string, message: string, details?: Record<string, unknown>) =>
    new AppError(400, code, message, details),
  tooManyRequests: (message = 'Too many requests. Please slow down.') =>
    new AppError(429, 'RATE_LIMITED', message),
  unavailable: (code: string, message: string) =>
    new AppError(503, code, message),
  internal: (message = 'Internal server error.') =>
    new AppError(500, 'INTERNAL_ERROR', message),
};
