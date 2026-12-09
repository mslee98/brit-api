import { BadRequestException } from '@nestjs/common';

export class DashboardDomainException {
  static invalidPeriod(): BadRequestException {
    return new BadRequestException({
      code: 'DASHBOARD_INVALID_PERIOD',
      message:
        '기간을 다시 골라 주세요. 날짜가 없거나, 미래 날짜이거나, 시작이 끝보다 늦어요.',
    });
  }

  static rangeTooLarge(): BadRequestException {
    return new BadRequestException({
      code: 'DASHBOARD_RANGE_TOO_LARGE',
      message:
        '기간이 너무 길어요. 일 단위는 92일, 주 단위는 104주, 월 단위는 60개월까지 볼 수 있어요.',
    });
  }
}
