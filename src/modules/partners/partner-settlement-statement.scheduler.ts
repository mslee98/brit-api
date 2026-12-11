import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';

import { PARTNER_SETTLEMENT_SCHEDULER_INTERVAL_MS } from './domain/constants/partner-settlement.constants';
import { PartnerSettlementStatementsService } from './partner-settlement-statements.service';

/**
 * AD-7 B: 정산 주기에 도달한 업체의 정산서를 만든다.
 * 서버가 멈췄던 동안의 기간은 이월로 넘기지 않고 오래된 기간부터 순서대로 만든다
 * (`generateScheduled`). 중복은 서비스의 lock·unique가 막는다.
 * 대상은 정산할 수수료가 있는 업체뿐이다(`findScheduledTargetPartnerIds`). 종료된 업체도 포함한다.
 */
@Injectable()
export class PartnerSettlementStatementScheduler {
  private readonly logger = new Logger(
    PartnerSettlementStatementScheduler.name,
  );
  private isRunning = false;

  constructor(
    private readonly statementsService: PartnerSettlementStatementsService,
  ) {}

  @Interval(PARTNER_SETTLEMENT_SCHEDULER_INTERVAL_MS)
  async generateDueStatements(): Promise<void> {
    if (this.isRunning) {
      return;
    }
    this.isRunning = true;
    try {
      // 정산할 수수료가 있는 업체만 — 5분마다 모든 업체에 트랜잭션을 열지 않는다
      const partnerIds =
        await this.statementsService.findScheduledTargetPartnerIds();
      const now = new Date();
      for (const partnerId of partnerIds) {
        try {
          const statements = await this.statementsService.generateScheduled(
            partnerId,
            now,
          );
          for (const statement of statements) {
            this.logger.log(
              `settlement statement created partner=${partnerId} statement=${statement.statementNumber} type=${statement.generationType} total=${statement.totalAmount}`,
            );
          }
        } catch (error) {
          this.logger.error(
            `settlement statement failed partner=${partnerId}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
    } finally {
      this.isRunning = false;
    }
  }
}
