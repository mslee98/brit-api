import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';

import { AuditLogService } from '../admins/audit-log.service';
import { AuditActionType } from '../admins/domain/enums/audit-action-type.enum';
import { AuditTargetType } from '../admins/domain/enums/audit-target-type.enum';
import { PartnerSettlementCycle } from './domain/enums/partner-settlement-cycle.enum';
import {
  PartnerSettlementEntityType,
  PartnerSettlementEventAction,
} from './domain/enums/partner-settlement-event.enum';
import { PartnerSettlementPolicySource } from './domain/enums/partner-settlement-policy-source.enum';
import { ChangePartnerSettlementPolicyDto } from './dto/partner-settlement-request.dto';
import { PartnerSettlementPolicyResponseDto } from './dto/partner-settlement-response.dto';
import { PartnerDomainException } from './exceptions/partner.exceptions';
import { PartnerSettlementEventEntity } from './infrastructure/entities/partner-settlement-event.entity';
import { PartnerSettlementPolicyEntity } from './infrastructure/entities/partner-settlement-policy.entity';
import { PartnerEntity } from './infrastructure/entities/partner.entity';
import { parseKstDate } from '../../common/utils/kst-range.util';

/** 업체 기본 정산 정책 — 일 정산, KST 0시 마감, 기한 3일 */
export const DEFAULT_SETTLEMENT_POLICY = {
  cycle: PartnerSettlementCycle.DAILY,
  weekday: null,
  monthDay: null,
  intervalDays: null,
  anchorDate: null,
  cutoffHour: 0,
  paymentDueDays: 3,
} as const;

/**
 * 지금 정책이 없으면 기본 정책을 만들고, 지금 정책을 돌려준다.
 * 동시에 불려도 `(partner_id) WHERE is_current` unique가 한 건만 남긴다.
 */
export async function ensureCurrentSettlementPolicy(
  manager: EntityManager,
  partnerId: string,
): Promise<PartnerSettlementPolicyEntity> {
  await manager.query(
    `
      INSERT INTO partner_settlement_policies (
        partner_id, cycle, cutoff_hour, payment_due_days, source, is_current, reason
      )
      VALUES ($1, $2, $3, $4, $5, true, $6)
      ON CONFLICT (partner_id) WHERE is_current DO NOTHING
    `,
    [
      partnerId,
      DEFAULT_SETTLEMENT_POLICY.cycle,
      DEFAULT_SETTLEMENT_POLICY.cutoffHour,
      DEFAULT_SETTLEMENT_POLICY.paymentDueDays,
      PartnerSettlementPolicySource.DEFAULT,
      '기본 정산 정책 — 일 정산',
    ],
  );
  return manager
    .getRepository(PartnerSettlementPolicyEntity)
    .findOneOrFail({ where: { partnerId, isCurrent: true } });
}

/** 주기별 필수 값만 남기고 나머지는 null — DB CHECK와 같은 규칙 */
export function normalizeSettlementPolicyInput(
  dto: Pick<
    ChangePartnerSettlementPolicyDto,
    'cycle' | 'weekday' | 'monthDay' | 'intervalDays' | 'anchorDate'
  >,
): Pick<
  PartnerSettlementPolicyEntity,
  'weekday' | 'monthDay' | 'intervalDays' | 'anchorDate'
> {
  const require = <T>(value: T | null | undefined, message: string): T => {
    if (value === null || value === undefined) {
      throw PartnerDomainException.settlementPolicyInvalid(message);
    }
    return value;
  };

  switch (dto.cycle) {
    case PartnerSettlementCycle.WEEKLY:
      return {
        weekday: require(dto.weekday, '주 정산은 정산 요일이 필요해요.'),
        monthDay: null,
        intervalDays: null,
        anchorDate: null,
      };
    case PartnerSettlementCycle.MONTHLY:
      return {
        weekday: null,
        monthDay: require(dto.monthDay, '월 정산은 정산일이 필요해요.'),
        intervalDays: null,
        anchorDate: null,
      };
    case PartnerSettlementCycle.EVERY_N_DAYS: {
      const anchorDate = require(dto.anchorDate, 'N일 정산은 시작일이 필요해요.');
      if (!parseKstDate(anchorDate)) {
        throw PartnerDomainException.settlementPolicyInvalid(
          '시작일 형식이 올바르지 않아요.',
        );
      }
      return {
        weekday: null,
        monthDay: null,
        intervalDays: require(dto.intervalDays, 'N일 정산은 간격(일)이 필요해요.'),
        anchorDate,
      };
    }
    default:
      return {
        weekday: null,
        monthDay: null,
        intervalDays: null,
        anchorDate: null,
      };
  }
}

function policyData(
  policy: PartnerSettlementPolicyEntity,
): Record<string, unknown> {
  return {
    id: policy.id,
    cycle: policy.cycle,
    weekday: policy.weekday,
    monthDay: policy.monthDay,
    intervalDays: policy.intervalDays,
    anchorDate: policy.anchorDate,
    cutoffHour: policy.cutoffHour,
    paymentDueDays: policy.paymentDueDays,
    source: policy.source,
  };
}

/**
 * 업체 정산 정책 (AD-7 B). 수수료 정책은 산정만, 정산 주기·기한은 여기서만 관리한다.
 * 바꾸면 새 행을 만들고 이전 행은 이력으로 남는다. 이미 만든 정산서는 snapshot이 있어 영향 없다.
 */
@Injectable()
export class PartnerSettlementPoliciesService {
  constructor(
    @InjectRepository(PartnerEntity)
    private readonly partnerRepository: Repository<PartnerEntity>,
    @InjectRepository(PartnerSettlementPolicyEntity)
    private readonly policyRepository: Repository<PartnerSettlementPolicyEntity>,
    private readonly auditLogService: AuditLogService,
    private readonly dataSource: DataSource,
  ) {}

  async getCurrent(
    partnerId: string,
  ): Promise<PartnerSettlementPolicyResponseDto> {
    await this.requirePartner(partnerId);
    const policy = await this.dataSource.transaction((manager) =>
      ensureCurrentSettlementPolicy(manager, partnerId),
    );
    return PartnerSettlementPolicyResponseDto.from(policy);
  }

  async listHistory(
    partnerId: string,
  ): Promise<PartnerSettlementPolicyResponseDto[]> {
    await this.requirePartner(partnerId);
    const rows = await this.policyRepository.find({
      where: { partnerId },
      order: { createdAt: 'DESC' },
    });
    return rows.map((row) => PartnerSettlementPolicyResponseDto.from(row));
  }

  async change(
    actorUserId: string,
    partnerId: string,
    dto: ChangePartnerSettlementPolicyDto,
    ipAddress: string | null,
  ): Promise<PartnerSettlementPolicyResponseDto> {
    const shape = normalizeSettlementPolicyInput(dto);
    const reason = dto.reason.trim();

    return this.dataSource.transaction(async (manager) => {
      const partner = await manager
        .getRepository(PartnerEntity)
        .createQueryBuilder('partner')
        .setLock('pessimistic_write')
        .where('partner.id = :partnerId', { partnerId })
        .getOne();
      if (!partner) {
        throw PartnerDomainException.notFound();
      }

      const repository = manager.getRepository(PartnerSettlementPolicyEntity);
      const previous = await ensureCurrentSettlementPolicy(manager, partnerId);
      await repository.update({ id: previous.id }, { isCurrent: false });

      const saved = await repository.save(
        repository.create({
          partnerId,
          cycle: dto.cycle,
          ...shape,
          cutoffHour: dto.cutoffHour,
          paymentDueDays: dto.paymentDueDays,
          source: PartnerSettlementPolicySource.ADMIN,
          isCurrent: true,
          requiresReview: false,
          reviewNote: null,
          reason,
          createdByUserId: actorUserId,
        }),
      );

      const beforeData = policyData(previous);
      const afterData = policyData(saved);
      await manager.getRepository(PartnerSettlementEventEntity).save(
        manager.getRepository(PartnerSettlementEventEntity).create({
          partnerId,
          entityType: PartnerSettlementEntityType.POLICY,
          entityId: saved.id,
          action: PartnerSettlementEventAction.POLICY_CHANGED,
          fromStatus: null,
          toStatus: null,
          beforeData,
          afterData,
          reason,
          actorUserId,
          ipAddress,
        }),
      );
      await this.auditLogService.writeInTransaction(manager, {
        actorUserId,
        actionType: AuditActionType.CHANGE_PARTNER_SETTLEMENT_POLICY,
        targetType: AuditTargetType.PARTNER_SETTLEMENT_POLICY,
        targetId: saved.id,
        beforeData,
        afterData,
        reason,
        ipAddress,
      });

      return PartnerSettlementPolicyResponseDto.from(saved);
    });
  }

  private async requirePartner(partnerId: string): Promise<void> {
    const exists = await this.partnerRepository.exists({
      where: { id: partnerId },
    });
    if (!exists) {
      throw PartnerDomainException.notFound();
    }
  }
}
