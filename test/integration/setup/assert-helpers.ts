import { HttpException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

export function getHttpExceptionCode(error: unknown): string | undefined {
  if (!(error instanceof HttpException)) return undefined;
  const body = error.getResponse();
  if (typeof body === 'object' && body !== null && 'code' in body) {
    return String((body as { code: unknown }).code);
  }
  return undefined;
}

export function expectPostgresUniqueViolation(error: unknown): void {
  expect(error).toBeInstanceOf(QueryFailedError);
  const driver = (error as QueryFailedError).driverError as {
    code?: string;
  };
  expect(driver?.code).toBe('23505');
}

export function expectCreditLimitExceeded(error: unknown): void {
  expect(getHttpExceptionCode(error)).toBe('PARTNER_CREDIT_LIMIT_EXCEEDED');
}
