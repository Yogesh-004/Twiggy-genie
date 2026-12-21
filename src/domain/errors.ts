export type DomainErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RESTAURANT_CLOSED'
  | 'DIFFERENT_RESTAURANT_IN_CART'
  | 'DIET_VIOLATION'
  | 'ALLERGEN_VIOLATION'
  | 'UNKNOWN_ALLERGEN'
  | 'BUDGET_EXCEEDED'
  | 'ETA_EXCEEDED'
  | 'EMPTY_CART'
  | 'PREVIEW_NOT_FOUND'
  | 'PREVIEW_EXPIRED'
  | 'PREVIEW_ALREADY_USED'
  | 'CART_CHANGED'
  | 'CONFIRMATION_REQUIRED'
  | 'HIGH_VALUE_CONFIRMATION_REQUIRED'
  | 'ORDER_CANNOT_BE_CANCELLED'
  | 'RATE_LIMITED'
  | 'LLM_UNAVAILABLE'
  | 'INTERNAL_ERROR';

export class DomainError extends Error {
  public readonly code: DomainErrorCode;
  public readonly httpStatus: number;
  public readonly nextStep?: string;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: DomainErrorCode,
    message: string,
    options?: {
      httpStatus?: number;
      nextStep?: string;
      details?: Record<string, unknown>;
    }
  ) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.httpStatus = options?.httpStatus ?? defaultStatusForCode(code);
    this.nextStep = options?.nextStep;
    this.details = options?.details;
  }

  toJSON() {
    return {
      ok: false as const,
      error: {
        code: this.code,
        message: this.message,
        ...(this.nextStep ? { next_step: this.nextStep } : {}),
        ...(this.details ? { details: this.details } : {})
      }
    };
  }
}

function defaultStatusForCode(code: DomainErrorCode): number {
  switch (code) {
    case 'VALIDATION_ERROR':
    case 'EMPTY_CART':
    case 'UNKNOWN_ALLERGEN':
      return 400;
    case 'UNAUTHENTICATED':
      return 401;
    case 'FORBIDDEN':
      return 403;
    case 'NOT_FOUND':
    case 'PREVIEW_NOT_FOUND':
      return 404;
    case 'CONFLICT':
    case 'RESTAURANT_CLOSED':
    case 'DIFFERENT_RESTAURANT_IN_CART':
    case 'DIET_VIOLATION':
    case 'ALLERGEN_VIOLATION':
    case 'BUDGET_EXCEEDED':
    case 'ETA_EXCEEDED':
    case 'PREVIEW_EXPIRED':
    case 'PREVIEW_ALREADY_USED':
    case 'CART_CHANGED':
    case 'CONFIRMATION_REQUIRED':
    case 'HIGH_VALUE_CONFIRMATION_REQUIRED':
    case 'ORDER_CANNOT_BE_CANCELLED':
      return 409;
    case 'RATE_LIMITED':
      return 429;
    case 'LLM_UNAVAILABLE':
      return 503;
    default:
      return 500;
  }
}
