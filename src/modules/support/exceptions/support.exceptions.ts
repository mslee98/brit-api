import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

export class SupportDomainException {
  static conversationNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'SUPPORT_CONVERSATION_NOT_FOUND',
      message: '상담을 찾을 수 없어요.',
    });
  }

  static accessDenied(): ForbiddenException {
    return new ForbiddenException({
      code: 'SUPPORT_ACCESS_DENIED',
      message: '이 상담에 접근할 수 없어요.',
    });
  }

  static conversationClosed(): ConflictException {
    return new ConflictException({
      code: 'SUPPORT_CONVERSATION_CLOSED',
      message: '종료된 상담에는 메시지를 보낼 수 없어요.',
    });
  }

  static alreadyAssigned(): ConflictException {
    return new ConflictException({
      code: 'SUPPORT_ALREADY_ASSIGNED',
      message: '이미 담당자가 배정된 상담이에요.',
    });
  }

  static notAssigned(): ConflictException {
    return new ConflictException({
      code: 'SUPPORT_NOT_ASSIGNED',
      message: '담당자가 배정된 뒤에 메시지를 보낼 수 있어요.',
    });
  }

  static escalateDisputeRequired(): ConflictException {
    return new ConflictException({
      code: 'SUPPORT_ESCALATE_DISPUTE_REQUIRED',
      message: '분쟁으로 넘기려면 분쟁 ID가 필요해요.',
    });
  }
}
