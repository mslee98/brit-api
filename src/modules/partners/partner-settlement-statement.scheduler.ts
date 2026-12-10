import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { PARTNER_SETTLEMENT_SCHEDULER_INTERVAL_MS } from './domain/constants/partner-settlement.constants';
import { PartnerEntity } from './infrastructure/entities/partner.entity';
import { PartnerSettlementStatementsService } from './partner-settlement-statements.service';

/**
 * AD-7 B: 정산 주기에 도달한 업체의 정산서를 만든다.
 * 업체마다 가장 최근 마감 기간 하나만 본다 — 놓친 기간의 수수료는 다음 정산서에 이월되므로
 * 서버가 멈췄다 돌아와도 누락이 없다. 중복은 서비스의 lock·unique가 막는다.
 * 종료된 업체도 받을 돈이 남을 수 있어 상태와 관계없이 본다.
 */
@Injectable()
export class PartnerSettlementStatementScheduler {
  private readonly logger = new Logger(
    PartnerSettlementStatementScheduler.name,
  );
  private isRunning = false;

  constructor(
    @InjectRepository(PartnerEntity)
    private readonly partnerRepository: Repository<PartnerEntity>,
    private readonly statementsService: PartnerSettlementStatementsService,
  ) {}

  @Interval(PARTNER_SETTLEMENT_SCHEDULER_INTERVAL_MS)
  async generateDueStatements(): Promise<void> {
    if (this.isRunning) {
      return;
    }
    this.isRunning = true;
    try {
      const partners = await this.partnerRepository.find({
        select: { id: true },
        order: { createdAt: 'ASC' },
      });
      const now = new Date();
      for (const partner of partners) {
        try {
          const statement = await this.statementsService.generateScheduled(
            partner.id,
            now,
          );
          if (statement) {
            this.logger.log(
              `settlement statement created partner=${partner.id} statement=${statement.statementNumber} total=${statement.totalAmount}`,
            );
          }
        } catch (error) {
          this.logger.error(
            `settlement statement failed partner=${partner.id}: ${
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
