import { BadRequestException } from '@nestjs/common';

export class DashboardDomainException {
  static invalidPeriod(): BadRequestException {
    return new BadRequestException({
      code: 'DASHBOARD_INVALID_PERIOD',
      message: '기간을 다시 골라 주세요. 날짜가 없거나 미래 날짜예요.',
    });
  }
}
