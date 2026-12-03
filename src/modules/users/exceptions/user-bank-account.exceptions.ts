import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

export class UserBankAccountDomainException {
  static userNotActive(): BadRequestException {
    return new BadRequestException({
      code: 'USER_NOT_ACTIVE',
      message: '계좌를 바꿀 수 있는 상태가 아니에요.',
    });
  }

  static changePending(): ConflictException {
    return new ConflictException({
      code: 'BANK_ACCOUNT_CHANGE_PENDING',
      message: '이미 심사 중인 계좌 변경 신청이 있어요.',
    });
  }

  static activeAccountRequired(): BadRequestException {
    return new BadRequestException({
      code: 'ACTIVE_BANK_ACCOUNT_REQUIRED',
      message: '활성 계좌가 없어 변경할 수 없어요.',
    });
  }

  static notFound(): NotFoundException {
    return new NotFoundException({
      code: 'BANK_ACCOUNT_NOT_FOUND',
      message: '계좌 신청을 찾을 수 없어요.',
    });
  }

  static notPendingChange(): ConflictException {
    return new ConflictException({
      code: 'BANK_ACCOUNT_NOT_PENDING',
      message: '이미 처리된 계좌 변경 신청이에요.',
    });
  }

  static rejectionReasonRequired(): BadRequestException {
    return new BadRequestException({
      code: 'BANK_ACCOUNT_REJECTION_REASON_REQUIRED',
      message: '반려 사유를 입력해 주세요.',
    });
  }
}
