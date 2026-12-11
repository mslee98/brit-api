import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Not, Repository } from 'typeorm';

import { buildPaginationMeta } from '../../common/dto/pagination-query.dto';
import { AuditLogService } from '../admins/audit-log.service';
import { AuditActionType } from '../admins/domain/enums/audit-action-type.enum';
import { AuditTargetType } from '../admins/domain/enums/audit-target-type.enum';
import { addAmount } from '../coins/utils/coin-amount.util';
import {
  PARTNER_SETTLEMENT_RECOVERY_MAX_PERIODS,
  SETTLEMENT_ITEM_RELEASE_STATEMENT_VOIDED,
} from './domain/constants/partner-settlement.constants';
import { PartnerExchangeType } from './domain/enums/partner-exchange-type.enum';
import { PartnerFeeAccrualStatus } from './domain/enums/partner-fee-accrual-status.enum';
import { PartnerSettlementAllocationStatus } from './domain/enums/partner-settlement-allocation-status.enum';
import {
  PartnerSettlementEntityType,
  PartnerSettlementEventAction,
} from './domain/enums/partner-settlement-event.enum';
import { PartnerSettlementCycle } from './domain/enums/partner-settlement-cycle.enum';
import { PartnerSettlementGenerationType } from './domain/enums/partner-settlement-generation-type.enum';
import { PartnerSettlementStatementStatus } from './domain/enums/partner-settlement-statement-status.enum';
import {
  SearchPartnerSettlementStatementsDto,
  VoidPartnerSettlementStatementDto,
} from './dto/partner-settlement-request.dto';
import {
  PartnerSettlementAllocationResponseDto,
  PartnerSettlementEventResponseDto,
  PartnerSettlementPage,
  PartnerSettlementStatementDetailResponseDto,
  PartnerSettlementStatementItemResponseDto,
  PartnerSettlementStatementResponseDto,
} from './dto/partner-settlement-response.dto';
import { PartnerDomainException } from './exceptions/partner.exceptions';
import { PartnerSettlementAllocationEntity } from './infrastructure/entities/partner-settlement-allocation.entity';
import { PartnerSettlementPolicyEntity } from './infrastructure/entities/partner-settlement-policy.entity';
import { PartnerSettlementStatementItemEntity } from './infrastructure/entities/partner-settlement-statement-item.entity';
import { PartnerSettlementStatementEntity } from './infrastructure/entities/partner-settlement-statement.entity';
import { PartnerEntity } from './infrastructure/entities/partner.entity';
import { ensureCurrentSettlementPolicy } from './partner-settlement-policies.service';
import {
  closedPeriodsAfter,
  latestClosedPeriod,
  settlementDueDates,
  type SettlementPeriod,
} from './utils/settlement-period.util';
import {
  buildSettlementNumber,
  findSettlementEvents,
  recordSettlementEvent,
  retryOnSettlementNumberCollision,
  settlementNumbersOf,
} from './utils/partner-settlement.util';

type Actor = { userId: string | null; ipAddress: string | null };

type BillableAccrualRow = {
  id: string;
  total_fee_amount: string;
  accrued_at: Date;
};

/**
 * 정산서 만들기 요청 — 스케줄러는 마감된 기간, 관리자는 기간 끝만 준다.
 * 최초 정산(INITIAL)은 정산 적용 시각 직전 경계까지의 미정산 수수료를 따로 묶는다.
 */
type GenerateRequest =
  | {
      type: PartnerSettlementGenerationType.SCHEDULED;
      period: SettlementPeriod;
    }
  | {
      type:
        | PartnerSettlementGenerationType.MANUAL
        | PartnerSettlementGenerationType.INITIAL;
      periodEnd: Date;
    };

function policySnapshot(
  policy: PartnerSettlementPolicyEntity,
): Record<string, unknown> {
  return {
    policyId: policy.id,
    cycle: policy.cycle,
    weekday: policy.weekday,
    monthDay: policy.monthDay,
    intervalDays: policy.intervalDays,
    anchorDate: policy.anchorDate,
    cutoffHour: policy.cutoffHour,
    paymentDueDays: policy.paymentDueDays,
  };
}

function statementStatusFor(
  paidAmount: string,
  totalAmount: string,
): PartnerSettlementStatementStatus {
  const paid = BigInt(paidAmount);
  if (paid === 0n) {
    return PartnerSettlementStatementStatus.ISSUED;
  }
  return paid < BigInt(totalAmount)
    ? PartnerSettlementStatementStatus.PARTIALLY_PAID
    : PartnerSettlementStatementStatus.PAID;
}

/**
 * 정산서 (AD-7 B).
 * - 기간 집계: 기간 끝 이전에 발생한 확정 수수료 중 유효한 정산서에 귀속되지 않은 것 전부.
 *   기간 시작 이후는 당기, 그 전(무효로 풀린 건·기간 마감 뒤 늦게 기록된 건)은 이월.
 * - 스케줄러가 멈췄던 기간은 이월로 넘기지 않고 오래된 기간부터 순서대로 만든다 (누락 정산 복구).
 * - 정산 적용 전 미정산분은 최초 정산(INITIAL) 한 장으로 따로 묶는다.
 * - 미납금은 그 정산서에 남는다. 새 정산서로 넘기지 않는다.
 * - 중복 방지: 업체별 advisory lock + `(partner, 기간) WHERE status<>'VOID'` unique
 *   + 항목 `(accrual) WHERE released_at IS NULL` unique.
 */
@Injectable()
export class PartnerSettlementStatementsService {
  constructor(
    @InjectRepository(PartnerEntity)
    private readonly partnerRepository: Repository<PartnerEntity>,
    @InjectRepository(PartnerSettlementStatementEntity)
    private readonly statementRepository: Repository<PartnerSettlementStatementEntity>,
    private readonly auditLogService: AuditLogService,
    private readonly dataSource: DataSource,
  ) {}

  /** excludeVoid: 업체 포털용 — 무효 정산서는 청구가 아니므로 빼고 보여 준다 */
  async list(
    partnerId: string,
    query: SearchPartnerSettlementStatementsDto,
    now = new Date(),
    options: { excludeVoid?: boolean } = {},
  ): Promise<PartnerSettlementPage<PartnerSettlementStatementResponseDto>> {
    await this.requirePartner(partnerId);
    const page = query.page ?? 1;
    const size = query.size ?? 20;
    const status =
      query.status ??
      (options.excludeVoid
        ? Not(PartnerSettlementStatementStatus.VOID)
        : undefined);
    const [rows, totalItems] = await this.statementRepository.findAndCount({
      where: { partnerId, ...(status ? { status } : {}) },
      order: { periodEnd: 'DESC', createdAt: 'DESC' },
      skip: (page - 1) * size,
      take: size,
    });
    return {
      items: rows.map((row) =>
        PartnerSettlementStatementResponseDto.from(row, now),
      ),
      pagination: buildPaginationMeta(page, size, totalItems),
    };
  }

  async getDetail(
    partnerId: string,
    statementId: string,
    now = new Date(),
  ): Promise<PartnerSettlementStatementDetailResponseDto> {
    const statement = await this.statementRepository.findOne({
      where: { id: statementId, partnerId },
    });
    if (!statement) {
      throw PartnerDomainException.settlementStatementNotFound();
    }

    const itemRows: Array<{
      id: string;
      accrual_id: string;
      partner_exchange_id: string;
      exchange_number: string | null;
      exchange_type: PartnerExchangeType;
      fee_amount: string;
      accrued_at: Date;
      is_carried_over: boolean;
      released_at: Date | null;
    }> = await this.dataSource.query(
      `
        SELECT i.id, i.accrual_id, a.partner_exchange_id, e.exchange_number,
               a.exchange_type, i.fee_amount::text AS fee_amount, i.accrued_at,
               i.is_carried_over, i.released_at
          FROM partner_settlement_statement_items i
          JOIN partner_fee_accruals a ON a.id = i.accrual_id
          LEFT JOIN partner_exchanges e ON e.id = a.partner_exchange_id
         WHERE i.statement_id = $1
         ORDER BY i.is_carried_over DESC, i.accrued_at ASC, i.id ASC
      `,
      [statementId],
    );

    const allocations = await this.dataSource
      .getRepository(PartnerSettlementAllocationEntity)
      .find({ where: { statementId }, order: { createdAt: 'ASC' } });
    const depositNumbers = await settlementNumbersOf(
      this.dataSource,
      'deposit',
      allocations.map((row) => row.depositId),
    );

    const events = await findSettlementEvents(this.dataSource, [
      { entityType: PartnerSettlementEntityType.STATEMENT, ids: [statementId] },
      {
        entityType: PartnerSettlementEntityType.ALLOCATION,
        ids: allocations.map((row) => row.id),
      },
    ]);

    const detail = Object.assign(
      new PartnerSettlementStatementDetailResponseDto(),
      PartnerSettlementStatementResponseDto.from(statement, now),
    );
    detail.items = itemRows.map((row) => {
      const item = new PartnerSettlementStatementItemResponseDto();
      item.id = row.id;
      item.accrualId = row.accrual_id;
      item.partnerExchangeId = row.partner_exchange_id;
      item.exchangeNumber = row.exchange_number;
      item.exchangeType = row.exchange_type;
      item.feeAmount = row.fee_amount;
      item.accruedAt = new Date(row.accrued_at).toISOString();
      item.isCarriedOver = row.is_carried_over;
      item.releasedAt = row.released_at
        ? new Date(row.released_at).toISOString()
        : null;
      return item;
    });
    detail.allocations = allocations.map((row) =>
      PartnerSettlementAllocationResponseDto.from(row, {
        depositNumber: depositNumbers.get(row.depositId) ?? null,
        statementNumber: statement.statementNumber,
      }),
    );
    detail.events = events.map((row) =>
      PartnerSettlementEventResponseDto.from(row),
    );
    return detail;
  }

  /** 관리자 수동 생성. 기간 시작 = 마지막 유효 정산서 끝 (없으면 가장 오래된 미귀속 수수료) */
  async createManual(
    actorUserId: string,
    partnerId: string,
    periodEnd: Date,
    ipAddress: string | null,
    now = new Date(),
  ): Promise<PartnerSettlementStatementResponseDto> {
    await this.requirePartner(partnerId);
    if (periodEnd.getTime() > now.getTime()) {
      throw PartnerDomainException.settlementPeriodInvalid();
    }
    const statement = await this.generate(
      partnerId,
      { type: PartnerSettlementGenerationType.MANUAL, periodEnd },
      { userId: actorUserId, ipAddress },
      now,
    );
    return PartnerSettlementStatementResponseDto.from(
      statement as PartnerSettlementStatementEntity,
      now,
    );
  }

  /**
   * 스케줄러 대상 업체 — 유효 정산서에 귀속되지 않은 확정 수수료가 있고, 지금 정책이 MANUAL이 아닌
   * (또는 정책이 아직 없는) 업체. 정산서는 수수료가 있어야만 생기므로 나머지는 볼 필요가 없다.
   * 종료된 업체도 받을 돈이 남을 수 있어 상태는 보지 않는다.
   */
  async findScheduledTargetPartnerIds(): Promise<string[]> {
    const rows: Array<{ partner_id: string }> = await this.dataSource.query(
      `
        SELECT DISTINCT a.partner_id
          FROM partner_fee_accruals a
          LEFT JOIN partner_settlement_policies p
            ON p.partner_id = a.partner_id AND p.is_current
         WHERE a.status = $1
           AND (p.id IS NULL OR p.cycle <> $2)
           AND NOT EXISTS (
             SELECT 1 FROM partner_settlement_statement_items i
              WHERE i.accrual_id = a.id AND i.released_at IS NULL
           )
         ORDER BY a.partner_id
      `,
      [PartnerFeeAccrualStatus.ACCRUED, PartnerSettlementCycle.MANUAL],
    );
    return rows.map((row) => row.partner_id);
  }

  /**
   * 스케줄러: 마지막 유효 정산서 이후 마감된 기간을 오래된 순으로 하나씩 만든다.
   * - 유효 정산서가 아직 없으면 정산 적용 시각(첫 정산 정책 생성) 직전 경계까지를 최초 정산으로 먼저 묶는다.
   * - 수수료가 없는 기간·무효로 만든 기간은 건너뛴다. 한 기간이 실패하면 예외를 그대로 던져
   *   뒤 기간을 만들지 않는다 — 다음 실행에서 같은 기간부터 다시 한다(순서 보장).
   * - 이미 만든 정산서는 다시 계산하지 않는다.
   */
  async generateScheduled(
    partnerId: string,
    now = new Date(),
  ): Promise<PartnerSettlementStatementEntity[]> {
    // 대부분 정책이 이미 있다 — 없을 때만 기본 정책을 만드는 트랜잭션을 연다
    const policy =
      (await this.dataSource
        .getRepository(PartnerSettlementPolicyEntity)
        .findOne({ where: { partnerId, isCurrent: true } })) ??
      (await this.dataSource.transaction((manager) =>
        ensureCurrentSettlementPolicy(manager, partnerId),
      ));
    if (policy.cycle === PartnerSettlementCycle.MANUAL) {
      return [];
    }

    // 정산할 수수료가 없으면 잠금 트랜잭션을 열지 않고 끝낸다
    const oldestBillableAt = await this.oldestBillableAccruedAt(partnerId);
    if (!oldestBillableAt) {
      return [];
    }

    const system: Actor = { userId: null, ipAddress: null };
    const created: PartnerSettlementStatementEntity[] = [];
    const last = await this.statementRepository
      .createQueryBuilder('statement')
      .where('statement.partnerId = :partnerId', { partnerId })
      .andWhere('statement.status <> :void', {
        void: PartnerSettlementStatementStatus.VOID,
      })
      .orderBy('statement.periodEnd', 'DESC')
      .getOne();

    let floor: Date;
    if (last) {
      floor = last.periodEnd;
    } else {
      const anchor = await this.settlementStartedAt(partnerId);
      floor = latestClosedPeriod(policy, anchor)?.end ?? anchor;
      // 첫 정산서는 경계 이전 수수료가 있을 때만 만든다 — 없으면 매번 빈 시도를 하지 않는다
      if (oldestBillableAt.getTime() < floor.getTime()) {
        const initial = await this.generate(
          partnerId,
          { type: PartnerSettlementGenerationType.INITIAL, periodEnd: floor },
          system,
          now,
        );
        if (initial) {
          created.push(initial);
        }
      }
    }

    // 수수료가 없는 빈 기간은 건너뛴다 — 가장 오래된 미귀속 수수료 직전 경계부터 본다
    const emptyUntil = latestClosedPeriod(policy, oldestBillableAt)?.end;
    if (emptyUntil && emptyUntil.getTime() > floor.getTime()) {
      floor = emptyUntil;
    }

    const periods = closedPeriodsAfter(
      policy,
      floor,
      now,
      PARTNER_SETTLEMENT_RECOVERY_MAX_PERIODS,
    );
    for (const period of periods) {
      const statement = await this.generate(
        partnerId,
        { type: PartnerSettlementGenerationType.SCHEDULED, period },
        system,
        now,
      );
      if (statement) {
        created.push(statement);
      }
    }
    return created;
  }

  async voidStatement(
    actorUserId: string,
    partnerId: string,
    statementId: string,
    dto: VoidPartnerSettlementStatementDto,
    ipAddress: string | null,
    now = new Date(),
  ): Promise<PartnerSettlementStatementResponseDto> {
    const reason = dto.reason.trim();
    return this.dataSource.transaction(async (manager) => {
      const statement = await this.lockStatement(
        manager,
        partnerId,
        statementId,
      );
      if (statement.status === PartnerSettlementStatementStatus.VOID) {
        throw PartnerDomainException.settlementStatementVoided();
      }
      const activeAllocations = await manager
        .getRepository(PartnerSettlementAllocationEntity)
        .count({
          where: {
            statementId,
            status: PartnerSettlementAllocationStatus.ACTIVE,
          },
        });
      if (activeAllocations > 0) {
        throw PartnerDomainException.settlementStatementHasAllocations();
      }

      const fromStatus = statement.status;
      await manager.getRepository(PartnerSettlementStatementEntity).update(
        { id: statementId },
        {
          status: PartnerSettlementStatementStatus.VOID,
          paidAt: null,
          voidedAt: now,
          voidedByUserId: actorUserId,
          voidReasonCode: dto.reasonCode,
          voidReason: reason,
        },
      );
      // 항목을 풀어 두면 다음 정산서가 이월로 가져간다. 귀속 이력은 그대로 남는다.
      // postgres UPDATE … RETURNING은 [행, 건수]로 돌아온다
      const [released]: [Array<{ accrual_id: string }>, number] =
        await manager.query(
          `
            UPDATE partner_settlement_statement_items
               SET released_at = $2, release_reason = $3
             WHERE statement_id = $1 AND released_at IS NULL
            RETURNING accrual_id
          `,
          [statementId, now, SETTLEMENT_ITEM_RELEASE_STATEMENT_VOIDED],
        );
      await this.markAccruals(
        manager,
        released.map((row) => row.accrual_id),
        PartnerFeeAccrualStatus.ACCRUED,
        null,
      );

      const afterData = {
        statementNumber: statement.statementNumber,
        reasonCode: dto.reasonCode,
        releasedItemCount: released.length,
        totalAmount: statement.totalAmount,
      };
      await recordSettlementEvent(manager, {
        partnerId,
        entityType: PartnerSettlementEntityType.STATEMENT,
        entityId: statementId,
        action: PartnerSettlementEventAction.STATEMENT_VOIDED,
        fromStatus,
        toStatus: PartnerSettlementStatementStatus.VOID,
        beforeData: { status: fromStatus },
        afterData,
        reason,
        actorUserId,
        ipAddress,
      });
      await this.auditLogService.writeInTransaction(manager, {
        actorUserId,
        actionType: AuditActionType.VOID_PARTNER_SETTLEMENT_STATEMENT,
        targetType: AuditTargetType.PARTNER_SETTLEMENT_STATEMENT,
        targetId: statementId,
        beforeData: { status: fromStatus },
        afterData: {
          status: PartnerSettlementStatementStatus.VOID,
          ...afterData,
        },
        reason,
        ipAddress,
      });

      const saved = await manager
        .getRepository(PartnerSettlementStatementEntity)
        .findOneOrFail({ where: { id: statementId } });
      return PartnerSettlementStatementResponseDto.from(saved, now);
    });
  }

  /** 정산서 행 잠금 (배분·무효 트랜잭션용). 다른 업체 정산서면 없는 것으로 본다 */
  async lockStatement(
    manager: EntityManager,
    partnerId: string,
    statementId: string,
  ): Promise<PartnerSettlementStatementEntity> {
    const statement = await manager
      .getRepository(PartnerSettlementStatementEntity)
      .createQueryBuilder('statement')
      .setLock('pessimistic_write')
      .where('statement.id = :statementId', { statementId })
      .andWhere('statement.partnerId = :partnerId', { partnerId })
      .getOne();
    if (!statement) {
      throw PartnerDomainException.settlementStatementNotFound();
    }
    return statement;
  }

  /**
   * 유효 배분 합으로 입금액·상태를 다시 계산한다. 호출한 쪽이 정산서를 잠근 상태여야 한다.
   * PAID가 되면 항목 수수료를 SETTLED로, PAID에서 풀리면 ACCRUED로 되돌린다.
   */
  async recalculate(
    manager: EntityManager,
    statement: PartnerSettlementStatementEntity,
    actor: Actor,
    reason: string | null,
    now: Date,
  ): Promise<PartnerSettlementStatementEntity> {
    const [{ paid }]: Array<{ paid: string }> = await manager.query(
      `
        SELECT COALESCE(SUM(krw_amount), 0)::text AS paid
          FROM partner_settlement_allocations
         WHERE statement_id = $1 AND status = $2
      `,
      [statement.id, PartnerSettlementAllocationStatus.ACTIVE],
    );
    if (BigInt(paid) > BigInt(statement.totalAmount)) {
      throw PartnerDomainException.settlementAllocationExceedsStatement();
    }

    const fromStatus = statement.status;
    const toStatus = statementStatusFor(paid, statement.totalAmount);
    const isPaid = toStatus === PartnerSettlementStatementStatus.PAID;
    const wasPaid = fromStatus === PartnerSettlementStatementStatus.PAID;
    const paidAt = isPaid ? (wasPaid ? statement.paidAt : now) : null;

    await manager
      .getRepository(PartnerSettlementStatementEntity)
      .update(
        { id: statement.id },
        { paidAmount: paid, status: toStatus, paidAt },
      );

    if (isPaid !== wasPaid) {
      const accrualIds: Array<{ accrual_id: string }> = await manager.query(
        `
          SELECT accrual_id FROM partner_settlement_statement_items
           WHERE statement_id = $1 AND released_at IS NULL
        `,
        [statement.id],
      );
      await this.markAccruals(
        manager,
        accrualIds.map((row) => row.accrual_id),
        isPaid
          ? PartnerFeeAccrualStatus.SETTLED
          : PartnerFeeAccrualStatus.ACCRUED,
        isPaid ? now : null,
      );
    }

    if (fromStatus !== toStatus) {
      await recordSettlementEvent(manager, {
        partnerId: statement.partnerId,
        entityType: PartnerSettlementEntityType.STATEMENT,
        entityId: statement.id,
        action: PartnerSettlementEventAction.STATEMENT_STATUS_CHANGED,
        fromStatus,
        toStatus,
        beforeData: { paidAmount: statement.paidAmount },
        afterData: { paidAmount: paid },
        reason,
        actorUserId: actor.userId,
        ipAddress: actor.ipAddress,
      });
    }

    statement.paidAmount = paid;
    statement.status = toStatus;
    statement.paidAt = paidAt;
    return statement;
  }

  private async generate(
    partnerId: string,
    request: GenerateRequest,
    actor: Actor,
    now: Date,
  ): Promise<PartnerSettlementStatementEntity | null> {
    const isManual = request.type === PartnerSettlementGenerationType.MANUAL;
    const periodEnd =
      request.type === PartnerSettlementGenerationType.SCHEDULED
        ? request.period.end
        : request.periodEnd;

    // 번호가 겹치면 트랜잭션째 다시 — 기간·대상 수수료도 잠금 아래에서 다시 계산한다
    return retryOnSettlementNumberCollision(() =>
      this.dataSource.transaction(async (manager) => {
        // 같은 업체 정산서 만들기는 한 번에 하나 — 기간·이월 계산이 서로 엇갈리지 않게
        await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
          `partner-settlement:${partnerId}`,
        ]);
        const policy = await ensureCurrentSettlementPolicy(manager, partnerId);

        const last = await manager
          .getRepository(PartnerSettlementStatementEntity)
          .createQueryBuilder('statement')
          .where('statement.partnerId = :partnerId', { partnerId })
          .andWhere('statement.status <> :void', {
            void: PartnerSettlementStatementStatus.VOID,
          })
          .orderBy('statement.periodEnd', 'DESC')
          .getOne();
        if (last && last.periodEnd.getTime() >= periodEnd.getTime()) {
          if (isManual) {
            throw PartnerDomainException.settlementPeriodInvalid();
          }
          return null;
        }
        // 무효로 만든 기간은 자동으로 다시 만들지 않는다 — 풀린 수수료는 다음 기간에 이월되고,
        // 같은 기간을 다시 묶을지는 관리자가 수동 생성으로 정한다.
        if (!isManual) {
          const isVoidedPeriod = await manager
            .getRepository(PartnerSettlementStatementEntity)
            .exists({
              where: {
                partnerId,
                periodEnd,
                status: PartnerSettlementStatementStatus.VOID,
              },
            });
          if (isVoidedPeriod) {
            return null;
          }
        }

        // 기간 끝 전 확정 수수료 중 유효한 귀속이 없는 것 — 행 잠금으로 동시 귀속을 막는다
        const billable: BillableAccrualRow[] = await manager.query(
          `
          SELECT a.id, a.total_fee_amount::text AS total_fee_amount, a.accrued_at
            FROM partner_fee_accruals a
           WHERE a.partner_id = $1
             AND a.status = $2
             AND a.accrued_at < $3
             AND NOT EXISTS (
               SELECT 1 FROM partner_settlement_statement_items i
                WHERE i.accrual_id = a.id AND i.released_at IS NULL
             )
           ORDER BY a.accrued_at ASC, a.id ASC
           FOR UPDATE OF a
        `,
          [partnerId, PartnerFeeAccrualStatus.ACCRUED, periodEnd],
        );
        if (billable.length === 0) {
          if (isManual) {
            throw PartnerDomainException.settlementNothingToBill();
          }
          return null;
        }

        // 기간 시작 — 수동·최초: 마지막 유효 정산서 끝(처음이면 가장 오래된 미귀속 수수료).
        // 스케줄러: 마감 기간 시작, 단 마지막 정산서 끝보다 앞서지 않게 (정책을 바꾼 직후 등).
        // 이 시작보다 앞선 미귀속 수수료는 이월로 들어간다.
        let periodStart: Date;
        if (request.type !== PartnerSettlementGenerationType.SCHEDULED) {
          periodStart = new Date(
            last ? last.periodEnd : new Date(billable[0].accrued_at),
          );
        } else {
          const naturalStart = request.period.start.getTime();
          periodStart = new Date(
            last
              ? Math.max(naturalStart, last.periodEnd.getTime())
              : naturalStart,
          );
        }

        let currentCount = 0;
        let currentAmount = '0';
        let carriedCount = 0;
        let carriedAmount = '0';
        const items = billable.map((row) => {
          const accruedAt = new Date(row.accrued_at);
          const isCarriedOver = accruedAt.getTime() < periodStart.getTime();
          if (isCarriedOver) {
            carriedCount += 1;
            carriedAmount = addAmount(carriedAmount, row.total_fee_amount);
          } else {
            currentCount += 1;
            currentAmount = addAmount(currentAmount, row.total_fee_amount);
          }
          return {
            accrualId: row.id,
            feeAmount: row.total_fee_amount,
            accruedAt,
            isCarriedOver,
          };
        });

        // 0원 수수료(0% 프로모션·원 미만 버림)만 묶이면 받을 돈이 없다 — 입금 없이 바로 정산 완료
        const totalAmount = addAmount(currentAmount, carriedAmount);
        const isSettledOnCreate = BigInt(totalAmount) === 0n;

        const { originalDueAt, dueAt } = settlementDueDates(
          periodEnd,
          policy.paymentDueDays,
          now,
        );
        const statementRepository = manager.getRepository(
          PartnerSettlementStatementEntity,
        );
        const statement = await statementRepository.save(
          statementRepository.create({
            statementNumber: buildSettlementNumber('PS', periodEnd),
            partnerId,
            settlementPolicyId: policy.id,
            policySnapshot: policySnapshot(policy),
            periodStart,
            periodEnd,
            dueAt,
            originalDueAt,
            generationType: request.type,
            currentCount,
            currentAmount,
            carriedCount,
            carriedAmount,
            totalAmount,
            paidAmount: '0',
            status: isSettledOnCreate
              ? PartnerSettlementStatementStatus.PAID
              : PartnerSettlementStatementStatus.ISSUED,
            paidAt: isSettledOnCreate ? now : null,
            voidedAt: null,
            voidedByUserId: null,
            voidReasonCode: null,
            voidReason: null,
            createdByUserId: actor.userId,
          }),
        );

        const itemRepository = manager.getRepository(
          PartnerSettlementStatementItemEntity,
        );
        await itemRepository.insert(
          items.map((item) => ({
            statementId: statement.id,
            partnerId,
            ...item,
            releasedAt: null,
            releaseReason: null,
          })),
        );
        if (isSettledOnCreate) {
          await this.markAccruals(
            manager,
            items.map((item) => item.accrualId),
            PartnerFeeAccrualStatus.SETTLED,
            now,
          );
        }

        const afterData = {
          statementNumber: statement.statementNumber,
          periodStart: periodStart.toISOString(),
          periodEnd: periodEnd.toISOString(),
          currentCount,
          currentAmount,
          carriedCount,
          carriedAmount,
          totalAmount: statement.totalAmount,
          generationType: request.type,
        };
        await recordSettlementEvent(manager, {
          partnerId,
          entityType: PartnerSettlementEntityType.STATEMENT,
          entityId: statement.id,
          action: PartnerSettlementEventAction.STATEMENT_CREATED,
          toStatus: statement.status,
          afterData,
          actorUserId: actor.userId,
          ipAddress: actor.ipAddress,
        });
        if (actor.userId) {
          await this.auditLogService.writeInTransaction(manager, {
            actorUserId: actor.userId,
            actionType: AuditActionType.CREATE_PARTNER_SETTLEMENT_STATEMENT,
            targetType: AuditTargetType.PARTNER_SETTLEMENT_STATEMENT,
            targetId: statement.id,
            beforeData: null,
            afterData,
            reason: null,
            ipAddress: actor.ipAddress,
          });
        }
        return statement;
      }),
    );
  }

  /** 정산 적용 시각 — 업체의 첫 정산 정책이 생긴 때 (기존 업체는 이관 시각, 새 업체는 생성 시각) */
  private async settlementStartedAt(partnerId: string): Promise<Date> {
    const rows: Array<{ started_at: Date }> = await this.dataSource.query(
      `SELECT MIN(created_at) AS started_at FROM partner_settlement_policies WHERE partner_id = $1`,
      [partnerId],
    );
    return new Date(rows[0].started_at);
  }

  /** 유효한 정산서에 귀속되지 않은 확정 수수료 중 가장 이른 발생 시각 */
  private async oldestBillableAccruedAt(
    partnerId: string,
  ): Promise<Date | null> {
    const rows: Array<{ accrued_at: Date | null }> =
      await this.dataSource.query(
        `
        SELECT MIN(a.accrued_at) AS accrued_at
          FROM partner_fee_accruals a
         WHERE a.partner_id = $1
           AND a.status = $2
           AND NOT EXISTS (
             SELECT 1 FROM partner_settlement_statement_items i
              WHERE i.accrual_id = a.id AND i.released_at IS NULL
           )
      `,
        [partnerId, PartnerFeeAccrualStatus.ACCRUED],
      );
    return rows[0].accrued_at ? new Date(rows[0].accrued_at) : null;
  }

  private async markAccruals(
    manager: EntityManager,
    accrualIds: string[],
    status: PartnerFeeAccrualStatus,
    settledAt: Date | null,
  ): Promise<void> {
    if (accrualIds.length === 0) {
      return;
    }
    await manager.query(
      `UPDATE partner_fee_accruals SET status = $2, settled_at = $3 WHERE id = ANY($1::uuid[])`,
      [accrualIds, status, settledAt],
    );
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
