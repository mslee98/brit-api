import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { ReadStream } from 'fs';
import { DataSource, EntityManager, Repository } from 'typeorm';

import { buildPaginationMeta } from '../../common/dto/pagination-query.dto';
import { AuditLogService } from '../admins/audit-log.service';
import { AuditActionType } from '../admins/domain/enums/audit-action-type.enum';
import { AuditTargetType } from '../admins/domain/enums/audit-target-type.enum';
import { addAmount, subAmount } from '../coins/utils/coin-amount.util';
import {
  SETTLEMENT_DEPOSIT_FUTURE_TOLERANCE_MS,
  SETTLEMENT_EVIDENCE_MAX_FILES_PER_DEPOSIT,
  SETTLEMENT_EVIDENCE_MAX_FILES_PER_REQUEST,
} from './domain/constants/partner-settlement.constants';
import { PartnerSettlementAllocationStatus } from './domain/enums/partner-settlement-allocation-status.enum';
import { PartnerSettlementDepositMethod } from './domain/enums/partner-settlement-deposit-method.enum';
import { PartnerSettlementDepositSource } from './domain/enums/partner-settlement-deposit-source.enum';
import { PartnerSettlementDepositStatus } from './domain/enums/partner-settlement-deposit-status.enum';
import {
  PartnerSettlementEntityType,
  PartnerSettlementEventAction,
} from './domain/enums/partner-settlement-event.enum';
import { PartnerSettlementStatementStatus } from './domain/enums/partner-settlement-statement-status.enum';
import {
  AllocatePartnerSettlementDepositDto,
  CancelPartnerSettlementDto,
  PartnerSettlementAllocationInputDto,
  RecordPartnerSettlementDepositDto,
  RecordPartnerSettlementRefundDto,
  SearchPartnerSettlementDepositsDto,
} from './dto/partner-settlement-request.dto';
import {
  PartnerSettlementAllocationResponseDto,
  PartnerSettlementDepositDetailResponseDto,
  PartnerSettlementDepositFileResponseDto,
  PartnerSettlementDepositResponseDto,
  PartnerSettlementEventResponseDto,
  PartnerSettlementPage,
  PartnerSettlementRefundResponseDto,
} from './dto/partner-settlement-response.dto';
import { PartnerDomainException } from './exceptions/partner.exceptions';
import { PartnerSettlementAllocationEntity } from './infrastructure/entities/partner-settlement-allocation.entity';
import { PartnerSettlementDepositFileEntity } from './infrastructure/entities/partner-settlement-deposit-file.entity';
import { PartnerSettlementDepositEntity } from './infrastructure/entities/partner-settlement-deposit.entity';
import { PartnerSettlementRefundEntity } from './infrastructure/entities/partner-settlement-refund.entity';
import { PartnerSettlementStatementEntity } from './infrastructure/entities/partner-settlement-statement.entity';
import { PartnerEntity } from './infrastructure/entities/partner.entity';
import {
  PartnerSettlementEvidenceStorage,
  type StoredSettlementEvidence,
} from './partner-settlement-evidence.storage';
import { PartnerSettlementStatementsService } from './partner-settlement-statements.service';
import {
  buildSettlementNumber,
  findSettlementEvents,
  hashSettlementDepositRequest,
  normalizeBankTransactionId,
  normalizeTxHash,
  recordSettlementEvent,
  retryOnSettlementNumberCollision,
  settlementNumbersOf,
  uniqueViolationConstraint,
  usdtToKrw,
} from './utils/partner-settlement.util';

type Actor = { userId: string; ipAddress: string | null };

/** 입금 등록 시 검증을 마친 수단별 값 */
type DepositFields = Pick<
  PartnerSettlementDepositEntity,
  | 'krwAmount'
  | 'network'
  | 'txHash'
  | 'eventIndex'
  | 'assetAmount'
  | 'fromAddress'
  | 'toAddress'
  | 'exchangeRate'
  | 'depositorName'
  | 'bankTransactionId'
>;

const IDEMPOTENCY_CONSTRAINT = 'ux_partner_settlement_deposits_idempotency';
const DUPLICATE_TRANSFER_CONSTRAINTS = new Set([
  'ux_partner_settlement_deposits_chain_transfer',
  'ux_partner_settlement_deposits_bank_tx',
]);

/** 입금 금액 정보 (감사·이력용 최소 값) */
function depositData(
  deposit: PartnerSettlementDepositEntity,
): Record<string, unknown> {
  return {
    depositNumber: deposit.depositNumber,
    method: deposit.method,
    krwAmount: deposit.krwAmount,
    depositedAt: deposit.depositedAt.toISOString(),
    network: deposit.network,
    txHash: deposit.txHash,
    eventIndex: deposit.eventIndex,
    assetAmount: deposit.assetAmount,
    exchangeRate: deposit.exchangeRate,
    depositorName: deposit.depositorName,
    bankTransactionId: deposit.bankTransactionId,
    allocatedKrwAmount: deposit.allocatedKrwAmount,
    refundedKrwAmount: deposit.refundedKrwAmount,
    status: deposit.status,
  };
}

function unallocatedOf(deposit: PartnerSettlementDepositEntity): string {
  return subAmount(
    subAmount(deposit.krwAmount, deposit.allocatedKrwAmount),
    deposit.refundedKrwAmount,
  );
}

/**
 * 정산 입금 (AD-7 B). 관리자가 은행·체인 탐색기에서 직접 확인한 뒤 등록한다(MVP 수동).
 * - 입금과 정산서는 별도. 배분(allocation)으로 연결하고, 부분·일괄 입금을 지원한다.
 * - 초과 입금은 자동 배분하지 않고 미배분 금액으로 남긴다.
 * - 입금 확인 취소(시스템 기록)와 실제 자금 반환 기록은 다른 동작이다.
 * - 잠금 순서: 입금 → 정산서(id 오름차순).
 */
@Injectable()
export class PartnerSettlementDepositsService {
  constructor(
    @InjectRepository(PartnerEntity)
    private readonly partnerRepository: Repository<PartnerEntity>,
    @InjectRepository(PartnerSettlementDepositEntity)
    private readonly depositRepository: Repository<PartnerSettlementDepositEntity>,
    private readonly statementsService: PartnerSettlementStatementsService,
    private readonly evidenceStorage: PartnerSettlementEvidenceStorage,
    private readonly auditLogService: AuditLogService,
    private readonly dataSource: DataSource,
  ) {}

  async list(
    partnerId: string,
    query: SearchPartnerSettlementDepositsDto,
  ): Promise<PartnerSettlementPage<PartnerSettlementDepositResponseDto>> {
    await this.requirePartner(partnerId);
    const page = query.page ?? 1;
    const size = query.size ?? 20;
    const [rows, totalItems] = await this.depositRepository.findAndCount({
      where: {
        partnerId,
        ...(query.status ? { status: query.status } : {}),
        ...(query.method ? { method: query.method } : {}),
      },
      order: { depositedAt: 'DESC', createdAt: 'DESC' },
      skip: (page - 1) * size,
      take: size,
    });
    return {
      items: rows.map((row) => PartnerSettlementDepositResponseDto.from(row)),
      pagination: buildPaginationMeta(page, size, totalItems),
    };
  }

  async getDetail(
    partnerId: string,
    depositId: string,
  ): Promise<PartnerSettlementDepositDetailResponseDto> {
    const deposit = await this.depositRepository.findOne({
      where: { id: depositId, partnerId },
    });
    if (!deposit) {
      throw PartnerDomainException.settlementDepositNotFound();
    }
    const [files, allocations, refunds] = await Promise.all([
      this.dataSource
        .getRepository(PartnerSettlementDepositFileEntity)
        .find({ where: { depositId }, order: { createdAt: 'ASC' } }),
      this.dataSource
        .getRepository(PartnerSettlementAllocationEntity)
        .find({ where: { depositId }, order: { createdAt: 'ASC' } }),
      this.dataSource
        .getRepository(PartnerSettlementRefundEntity)
        .find({ where: { depositId }, order: { createdAt: 'ASC' } }),
    ]);
    const statementNumbers = await settlementNumbersOf(
      this.dataSource,
      'statement',
      allocations.map((row) => row.statementId),
    );
    const events = await findSettlementEvents(this.dataSource, [
      { entityType: PartnerSettlementEntityType.DEPOSIT, ids: [depositId] },
      {
        entityType: PartnerSettlementEntityType.ALLOCATION,
        ids: allocations.map((row) => row.id),
      },
    ]);

    const detail = Object.assign(
      new PartnerSettlementDepositDetailResponseDto(),
      PartnerSettlementDepositResponseDto.from(deposit),
    );
    detail.files = files.map((row) =>
      PartnerSettlementDepositFileResponseDto.from(row, partnerId),
    );
    detail.allocations = allocations.map((row) =>
      PartnerSettlementAllocationResponseDto.from(row, {
        depositNumber: deposit.depositNumber,
        statementNumber: statementNumbers.get(row.statementId) ?? null,
      }),
    );
    detail.refunds = refunds.map((row) =>
      PartnerSettlementRefundResponseDto.from(row),
    );
    detail.events = events.map((row) =>
      PartnerSettlementEventResponseDto.from(row),
    );
    return detail;
  }

  /**
   * 입금 등록 (+ 선택 배분). 같은 Idempotency-Key·같은 내용 재요청은 처음 결과를 돌려주고,
   * 내용이 다르면 `IDEMPOTENCY_KEY_CONFLICT`(409)로 거절한다 (Coin 조정 API와 같은 규칙).
   * 같은 체인 Transfer(네트워크·TXID·이벤트)나 은행 거래번호는 두 번 등록되지 않는다.
   */
  async record(
    actor: Actor,
    partnerId: string,
    dto: RecordPartnerSettlementDepositDto,
    idempotencyKey: string | undefined,
    now = new Date(),
  ): Promise<PartnerSettlementDepositDetailResponseDto> {
    const key = idempotencyKey?.trim();
    if (!key || key.length > 100) {
      throw PartnerDomainException.settlementIdempotencyKeyRequired();
    }
    await this.requirePartner(partnerId);

    const fields = this.validateDepositFields(dto);
    const depositedAt = new Date(dto.depositedAt);
    const memo = dto.memo?.trim() || null;
    const requestHash = hashSettlementDepositRequest({
      partnerId,
      method: dto.method,
      ...fields,
      depositedAt,
      memo,
      allocations: dto.allocations ?? [],
    });

    const replay = await this.findByIdempotencyKey(partnerId, key, requestHash);
    if (replay) {
      return replay;
    }

    if (
      depositedAt.getTime() >
      now.getTime() + SETTLEMENT_DEPOSIT_FUTURE_TOLERANCE_MS
    ) {
      throw PartnerDomainException.settlementDepositInvalid(
        '입금 시각이 지금보다 뒤예요.',
      );
    }

    try {
      // 입금 번호가 겹치면 트랜잭션째 다시 (번호는 매번 새로 만든다)
      const depositId = await retryOnSettlementNumberCollision(() =>
        this.dataSource.transaction(async (manager) => {
          const repository = manager.getRepository(
            PartnerSettlementDepositEntity,
          );
          const deposit = await repository.save(
            repository.create({
              depositNumber: buildSettlementNumber('PD', now),
              partnerId,
              method: dto.method,
              source: PartnerSettlementDepositSource.MANUAL,
              externalReference: null,
              ...fields,
              depositedAt,
              memo,
              status: PartnerSettlementDepositStatus.CONFIRMED,
              allocatedKrwAmount: '0',
              refundedKrwAmount: '0',
              idempotencyKey: key,
              requestHash,
              recordedByUserId: actor.userId,
              canceledAt: null,
              canceledByUserId: null,
              cancelReason: null,
            }),
          );

          const afterData = depositData(deposit);
          await recordSettlementEvent(manager, {
            partnerId,
            entityType: PartnerSettlementEntityType.DEPOSIT,
            entityId: deposit.id,
            action: PartnerSettlementEventAction.DEPOSIT_RECORDED,
            toStatus: deposit.status,
            afterData,
            reason: deposit.memo,
            actorUserId: actor.userId,
            ipAddress: actor.ipAddress,
          });
          await this.auditLogService.writeInTransaction(manager, {
            actorUserId: actor.userId,
            actionType: AuditActionType.RECORD_PARTNER_SETTLEMENT_DEPOSIT,
            targetType: AuditTargetType.PARTNER_SETTLEMENT_DEPOSIT,
            targetId: deposit.id,
            beforeData: null,
            afterData: { partnerId, ...afterData },
            reason: deposit.memo,
            ipAddress: actor.ipAddress,
          });

          if (dto.allocations?.length) {
            await this.allocateInTransaction(
              manager,
              deposit,
              dto.allocations,
              actor,
              now,
            );
          }
          return deposit.id;
        }),
      );
      return this.getDetail(partnerId, depositId);
    } catch (error) {
      const constraint = uniqueViolationConstraint(error);
      if (constraint === IDEMPOTENCY_CONSTRAINT) {
        // 같은 키가 동시에 들어와 다른 쪽이 먼저 저장했다
        const winner = await this.findByIdempotencyKey(
          partnerId,
          key,
          requestHash,
        );
        if (winner) {
          return winner;
        }
      }
      if (
        constraint !== null &&
        DUPLICATE_TRANSFER_CONSTRAINTS.has(constraint)
      ) {
        throw PartnerDomainException.settlementDepositDuplicateTransfer();
      }
      throw error;
    }
  }

  async allocate(
    actor: Actor,
    partnerId: string,
    depositId: string,
    dto: AllocatePartnerSettlementDepositDto,
    now = new Date(),
  ): Promise<PartnerSettlementDepositDetailResponseDto> {
    await this.dataSource.transaction(async (manager) => {
      const deposit = await this.lockDeposit(manager, partnerId, depositId);
      if (deposit.status !== PartnerSettlementDepositStatus.CONFIRMED) {
        throw PartnerDomainException.settlementDepositCanceled();
      }
      await this.allocateInTransaction(
        manager,
        deposit,
        dto.allocations,
        actor,
        now,
      );
    });
    return this.getDetail(partnerId, depositId);
  }

  /** 정산 완료 취소 — 배분 하나를 취소하고 정산서를 다시 계산한다 (SYS_ADMIN) */
  async cancelAllocation(
    actor: Actor,
    partnerId: string,
    allocationId: string,
    dto: CancelPartnerSettlementDto,
    now = new Date(),
  ): Promise<PartnerSettlementAllocationResponseDto> {
    const reason = dto.reason.trim();
    return this.dataSource.transaction(async (manager) => {
      const allocationRepository = manager.getRepository(
        PartnerSettlementAllocationEntity,
      );
      const allocation = await allocationRepository.findOne({
        where: { id: allocationId, partnerId },
      });
      if (!allocation) {
        throw PartnerDomainException.settlementAllocationNotFound();
      }
      const deposit = await this.lockDeposit(
        manager,
        partnerId,
        allocation.depositId,
      );
      const statement = await this.statementsService.lockStatement(
        manager,
        partnerId,
        allocation.statementId,
      );
      // 잠근 뒤 다시 읽어 상태를 확정한다
      const locked = await allocationRepository.findOneOrFail({
        where: { id: allocationId },
      });
      if (locked.status !== PartnerSettlementAllocationStatus.ACTIVE) {
        throw PartnerDomainException.settlementAllocationCanceled();
      }

      await this.cancelAllocationRow(
        manager,
        locked,
        deposit,
        statement,
        actor,
        reason,
        now,
      );
      await this.auditLogService.writeInTransaction(manager, {
        actorUserId: actor.userId,
        actionType: AuditActionType.CANCEL_PARTNER_SETTLEMENT_ALLOCATION,
        targetType: AuditTargetType.PARTNER_SETTLEMENT_ALLOCATION,
        targetId: locked.id,
        beforeData: {
          status: PartnerSettlementAllocationStatus.ACTIVE,
          statementStatus: statement.status,
        },
        afterData: {
          status: PartnerSettlementAllocationStatus.CANCELED,
          depositNumber: deposit.depositNumber,
          statementNumber: statement.statementNumber,
          krwAmount: locked.krwAmount,
        },
        reason,
        ipAddress: actor.ipAddress,
      });

      const saved = await allocationRepository.findOneOrFail({
        where: { id: allocationId },
      });
      return PartnerSettlementAllocationResponseDto.from(saved, {
        depositNumber: deposit.depositNumber,
        statementNumber: statement.statementNumber,
      });
    });
  }

  /**
   * 입금 확인 취소 — 시스템 기록만 취소한다(실제 자금 반환과 별개). 유효 배분은 모두 함께 취소된다.
   * 기록은 지우지 않는다 (SYS_ADMIN).
   */
  async cancelDeposit(
    actor: Actor,
    partnerId: string,
    depositId: string,
    dto: CancelPartnerSettlementDto,
    now = new Date(),
  ): Promise<PartnerSettlementDepositDetailResponseDto> {
    const reason = dto.reason.trim();
    await this.dataSource.transaction(async (manager) => {
      const deposit = await this.lockDeposit(manager, partnerId, depositId);
      if (deposit.status !== PartnerSettlementDepositStatus.CONFIRMED) {
        throw PartnerDomainException.settlementDepositCanceled();
      }
      const before = depositData(deposit);

      const activeAllocations = await manager
        .getRepository(PartnerSettlementAllocationEntity)
        .find({
          where: {
            depositId,
            status: PartnerSettlementAllocationStatus.ACTIVE,
          },
          order: { statementId: 'ASC' },
        });
      for (const allocation of activeAllocations) {
        const statement = await this.statementsService.lockStatement(
          manager,
          partnerId,
          allocation.statementId,
        );
        await this.cancelAllocationRow(
          manager,
          allocation,
          deposit,
          statement,
          actor,
          reason,
          now,
        );
      }

      await manager.getRepository(PartnerSettlementDepositEntity).update(
        { id: depositId },
        {
          status: PartnerSettlementDepositStatus.CANCELED,
          canceledAt: now,
          canceledByUserId: actor.userId,
          cancelReason: reason,
        },
      );
      const after = {
        ...before,
        status: PartnerSettlementDepositStatus.CANCELED,
        allocatedKrwAmount: deposit.allocatedKrwAmount,
        canceledAllocationCount: activeAllocations.length,
      };
      await recordSettlementEvent(manager, {
        partnerId,
        entityType: PartnerSettlementEntityType.DEPOSIT,
        entityId: depositId,
        action: PartnerSettlementEventAction.DEPOSIT_CANCELED,
        fromStatus: PartnerSettlementDepositStatus.CONFIRMED,
        toStatus: PartnerSettlementDepositStatus.CANCELED,
        beforeData: before,
        afterData: after,
        reason,
        actorUserId: actor.userId,
        ipAddress: actor.ipAddress,
      });
      await this.auditLogService.writeInTransaction(manager, {
        actorUserId: actor.userId,
        actionType: AuditActionType.CANCEL_PARTNER_SETTLEMENT_DEPOSIT,
        targetType: AuditTargetType.PARTNER_SETTLEMENT_DEPOSIT,
        targetId: depositId,
        beforeData: before,
        afterData: after,
        reason,
        ipAddress: actor.ipAddress,
      });
    });
    return this.getDetail(partnerId, depositId);
  }

  /** 실제 자금 반환 기록 — 미배분 금액 안에서만 (SYS_ADMIN). 건별 행 + 입금 합계 캐시 + 이력 */
  async recordRefund(
    actor: Actor,
    partnerId: string,
    depositId: string,
    dto: RecordPartnerSettlementRefundDto,
  ): Promise<PartnerSettlementDepositDetailResponseDto> {
    const reason = dto.reason.trim();
    await this.dataSource.transaction(async (manager) => {
      const deposit = await this.lockDeposit(manager, partnerId, depositId);
      if (deposit.status !== PartnerSettlementDepositStatus.CONFIRMED) {
        throw PartnerDomainException.settlementDepositCanceled();
      }
      if (BigInt(dto.krwAmount) > BigInt(unallocatedOf(deposit))) {
        throw PartnerDomainException.settlementRefundExceedsUnallocated();
      }
      const refunded = addAmount(deposit.refundedKrwAmount, dto.krwAmount);
      await manager
        .getRepository(PartnerSettlementDepositEntity)
        .update({ id: depositId }, { refundedKrwAmount: refunded });
      const refundRepository = manager.getRepository(
        PartnerSettlementRefundEntity,
      );
      await refundRepository.insert(
        refundRepository.create({
          depositId,
          partnerId,
          krwAmount: dto.krwAmount,
          refundedAt: new Date(dto.refundedAt),
          reference: dto.reference?.trim() || null,
          reason,
          recordedByUserId: actor.userId,
        }),
      );

      const before = { refundedKrwAmount: deposit.refundedKrwAmount };
      const after = {
        refundedKrwAmount: refunded,
        krwAmount: dto.krwAmount,
        refundedAt: new Date(dto.refundedAt).toISOString(),
        reference: dto.reference?.trim() || null,
      };
      await recordSettlementEvent(manager, {
        partnerId,
        entityType: PartnerSettlementEntityType.DEPOSIT,
        entityId: depositId,
        action: PartnerSettlementEventAction.DEPOSIT_REFUND_RECORDED,
        beforeData: before,
        afterData: after,
        reason,
        actorUserId: actor.userId,
        ipAddress: actor.ipAddress,
      });
      await this.auditLogService.writeInTransaction(manager, {
        actorUserId: actor.userId,
        actionType: AuditActionType.RECORD_PARTNER_SETTLEMENT_REFUND,
        targetType: AuditTargetType.PARTNER_SETTLEMENT_DEPOSIT,
        targetId: depositId,
        beforeData: before,
        afterData: after,
        reason,
        ipAddress: actor.ipAddress,
      });
    });
    return this.getDetail(partnerId, depositId);
  }

  /**
   * 증빙 파일 첨부 (이미지·PDF, 여러 개, 비공개 저장). 형식을 먼저 다 검사한다.
   * 입금 행을 잠근 채 개수 확인 → 파일 쓰기 → 행 저장을 한 트랜잭션에서 한다 — 동시에 올려도
   * 입금당 상한을 넘지 않는다. 트랜잭션이 실패하면 이미 쓴 파일을 지워 고아 파일을 남기지 않는다.
   */
  async attachFiles(
    actor: Actor,
    partnerId: string,
    depositId: string,
    files: Express.Multer.File[] | undefined,
  ): Promise<PartnerSettlementDepositDetailResponseDto> {
    const list = files ?? [];
    if (list.length === 0) {
      throw PartnerDomainException.settlementEvidenceInvalid(
        '첨부할 파일을 골라 주세요.',
      );
    }
    if (list.length > SETTLEMENT_EVIDENCE_MAX_FILES_PER_REQUEST) {
      throw PartnerDomainException.settlementEvidenceInvalid(
        `한 번에 ${SETTLEMENT_EVIDENCE_MAX_FILES_PER_REQUEST}개까지 첨부할 수 있어요.`,
      );
    }
    this.evidenceStorage.validate(list);

    const stored: StoredSettlementEvidence[] = [];
    try {
      await this.dataSource.transaction(async (manager) => {
        const deposit = await this.lockDeposit(manager, partnerId, depositId);
        if (deposit.status !== PartnerSettlementDepositStatus.CONFIRMED) {
          throw PartnerDomainException.settlementDepositCanceled();
        }
        const repository = manager.getRepository(
          PartnerSettlementDepositFileEntity,
        );
        const existing = await repository.count({ where: { depositId } });
        if (
          existing + list.length >
          SETTLEMENT_EVIDENCE_MAX_FILES_PER_DEPOSIT
        ) {
          throw PartnerDomainException.settlementEvidenceInvalid(
            `입금 하나에 증빙은 ${SETTLEMENT_EVIDENCE_MAX_FILES_PER_DEPOSIT}개까지예요.`,
          );
        }

        // 로컬 디스크 쓰기 — 외부 호출이 아니라 잠금 안에서 해도 짧다
        for (const file of list) {
          stored.push(await this.evidenceStorage.save(depositId, file));
        }
        await repository.insert(
          stored.map((file) =>
            repository.create({
              depositId,
              ...file,
              uploadedByUserId: actor.userId,
            }),
          ),
        );
        await recordSettlementEvent(manager, {
          partnerId,
          entityType: PartnerSettlementEntityType.DEPOSIT,
          entityId: depositId,
          action: PartnerSettlementEventAction.DEPOSIT_FILE_ATTACHED,
          afterData: {
            files: stored.map((file) => ({
              originalName: file.originalName,
              mimeType: file.mimeType,
              sizeBytes: file.sizeBytes,
            })),
          },
          actorUserId: actor.userId,
          ipAddress: actor.ipAddress,
        });
      });
    } catch (error) {
      await this.evidenceStorage.removeQuietly(
        stored.map((file) => file.storageKey),
      );
      throw error;
    }
    return this.getDetail(partnerId, depositId);
  }

  /** 증빙 파일 내려받기 (관리자 인증 API — 정적 공개 경로 없음) */
  async openFile(
    partnerId: string,
    depositId: string,
    fileId: string,
    actor: Actor,
  ): Promise<{
    stream: ReadStream;
    sizeBytes: number;
    mimeType: string;
    originalName: string;
  }> {
    const file = await this.dataSource
      .getRepository(PartnerSettlementDepositFileEntity)
      .createQueryBuilder('file')
      .innerJoin(
        PartnerSettlementDepositEntity,
        'deposit',
        'deposit.id = file.depositId',
      )
      .where('file.id = :fileId', { fileId })
      .andWhere('file.depositId = :depositId', { depositId })
      .andWhere('deposit.partnerId = :partnerId', { partnerId })
      .getOne();
    if (!file) {
      throw PartnerDomainException.settlementEvidenceNotFound();
    }
    const opened = await this.evidenceStorage.open(file.storageKey);
    if (!opened) {
      throw PartnerDomainException.settlementEvidenceNotFound();
    }
    // 은행 내역이 담길 수 있는 비공개 파일이라 누가 열었는지 남긴다
    await this.auditLogService.write({
      actorUserId: actor.userId,
      actionType: AuditActionType.VIEW_PARTNER_SETTLEMENT_EVIDENCE,
      targetType: AuditTargetType.PARTNER_SETTLEMENT_DEPOSIT,
      targetId: depositId,
      beforeData: null,
      afterData: { partnerId, fileId },
      reason: null,
      ipAddress: actor.ipAddress,
    });
    return {
      ...opened,
      mimeType: file.mimeType,
      originalName: file.originalName,
    };
  }

  /** 입금 잔액·정산서 잔액 안에서 배분하고 정산서를 다시 계산한다. 입금은 잠긴 상태여야 한다 */
  private async allocateInTransaction(
    manager: EntityManager,
    deposit: PartnerSettlementDepositEntity,
    inputs: PartnerSettlementAllocationInputDto[],
    actor: Actor,
    now: Date,
  ): Promise<void> {
    // 같은 정산서가 여러 번 오면 합친다
    const amountByStatement = new Map<string, string>();
    for (const input of inputs) {
      amountByStatement.set(
        input.statementId,
        addAmount(
          amountByStatement.get(input.statementId) ?? '0',
          input.krwAmount,
        ),
      );
    }
    const total = [...amountByStatement.values()].reduce(
      (sum, amount) => addAmount(sum, amount),
      '0',
    );
    if (BigInt(total) > BigInt(unallocatedOf(deposit))) {
      throw PartnerDomainException.settlementAllocationExceedsDeposit();
    }

    const allocationRepository = manager.getRepository(
      PartnerSettlementAllocationEntity,
    );
    const statementIds = [...amountByStatement.keys()].sort();
    for (const statementId of statementIds) {
      const amount = amountByStatement.get(statementId) as string;
      const statement = await this.statementsService.lockStatement(
        manager,
        deposit.partnerId,
        statementId,
      );
      if (statement.status === PartnerSettlementStatementStatus.VOID) {
        throw PartnerDomainException.settlementStatementVoided();
      }
      const outstanding = subAmount(
        statement.totalAmount,
        statement.paidAmount,
      );
      if (BigInt(amount) > BigInt(outstanding)) {
        throw PartnerDomainException.settlementAllocationExceedsStatement();
      }

      const allocation = await allocationRepository.save(
        allocationRepository.create({
          partnerId: deposit.partnerId,
          depositId: deposit.id,
          statementId,
          krwAmount: amount,
          status: PartnerSettlementAllocationStatus.ACTIVE,
          createdByUserId: actor.userId,
          canceledAt: null,
          canceledByUserId: null,
          cancelReason: null,
        }),
      );
      await recordSettlementEvent(manager, {
        partnerId: deposit.partnerId,
        entityType: PartnerSettlementEntityType.ALLOCATION,
        entityId: allocation.id,
        action: PartnerSettlementEventAction.ALLOCATION_CREATED,
        toStatus: allocation.status,
        afterData: {
          depositNumber: deposit.depositNumber,
          statementNumber: statement.statementNumber,
          krwAmount: amount,
        },
        actorUserId: actor.userId,
        ipAddress: actor.ipAddress,
      });
      await this.statementsService.recalculate(
        manager,
        statement,
        actor,
        null,
        now,
      );
    }

    deposit.allocatedKrwAmount = addAmount(deposit.allocatedKrwAmount, total);
    await manager
      .getRepository(PartnerSettlementDepositEntity)
      .update(
        { id: deposit.id },
        { allocatedKrwAmount: deposit.allocatedKrwAmount },
      );
    await this.auditLogService.writeInTransaction(manager, {
      actorUserId: actor.userId,
      actionType: AuditActionType.ALLOCATE_PARTNER_SETTLEMENT_DEPOSIT,
      targetType: AuditTargetType.PARTNER_SETTLEMENT_DEPOSIT,
      targetId: deposit.id,
      beforeData: null,
      afterData: {
        depositNumber: deposit.depositNumber,
        allocations: statementIds.map((statementId) => ({
          statementId,
          krwAmount: amountByStatement.get(statementId),
        })),
      },
      reason: null,
      ipAddress: actor.ipAddress,
    });
  }

  /** 배분 1건 취소 + 입금 배분액 차감 + 정산서 재계산. 입금·정산서는 잠긴 상태여야 한다 */
  private async cancelAllocationRow(
    manager: EntityManager,
    allocation: PartnerSettlementAllocationEntity,
    deposit: PartnerSettlementDepositEntity,
    statement: PartnerSettlementStatementEntity,
    actor: Actor,
    reason: string,
    now: Date,
  ): Promise<void> {
    await manager.getRepository(PartnerSettlementAllocationEntity).update(
      { id: allocation.id },
      {
        status: PartnerSettlementAllocationStatus.CANCELED,
        canceledAt: now,
        canceledByUserId: actor.userId,
        cancelReason: reason,
      },
    );
    deposit.allocatedKrwAmount = subAmount(
      deposit.allocatedKrwAmount,
      allocation.krwAmount,
    );
    await manager
      .getRepository(PartnerSettlementDepositEntity)
      .update(
        { id: deposit.id },
        { allocatedKrwAmount: deposit.allocatedKrwAmount },
      );
    await recordSettlementEvent(manager, {
      partnerId: allocation.partnerId,
      entityType: PartnerSettlementEntityType.ALLOCATION,
      entityId: allocation.id,
      action: PartnerSettlementEventAction.ALLOCATION_CANCELED,
      fromStatus: PartnerSettlementAllocationStatus.ACTIVE,
      toStatus: PartnerSettlementAllocationStatus.CANCELED,
      beforeData: { krwAmount: allocation.krwAmount },
      afterData: {
        depositNumber: deposit.depositNumber,
        statementNumber: statement.statementNumber,
      },
      reason,
      actorUserId: actor.userId,
      ipAddress: actor.ipAddress,
    });
    await this.statementsService.recalculate(
      manager,
      statement,
      actor,
      reason,
      now,
    );
  }

  /** 수단별 필수 값 검사 + 원화 인정액 계산 */
  private validateDepositFields(
    dto: RecordPartnerSettlementDepositDto,
  ): DepositFields {
    const invalid = (message: string) =>
      PartnerDomainException.settlementDepositInvalid(message);

    if (dto.method === PartnerSettlementDepositMethod.BANK_TRANSFER) {
      if (
        dto.network ||
        dto.txHash ||
        dto.assetAmount ||
        dto.exchangeRate ||
        dto.fromAddress ||
        dto.toAddress ||
        dto.eventIndex !== undefined
      ) {
        throw invalid('계좌이체에는 USDT 송금 정보를 넣지 않아요.');
      }
      if (!dto.depositorName?.trim()) {
        throw invalid('입금자명을 입력해 주세요.');
      }
      if (!dto.krwAmount) {
        throw invalid('실제 입금액을 입력해 주세요.');
      }
      return {
        krwAmount: dto.krwAmount,
        network: null,
        txHash: null,
        eventIndex: null,
        assetAmount: null,
        fromAddress: null,
        toAddress: null,
        exchangeRate: null,
        depositorName: dto.depositorName.trim(),
        bankTransactionId: dto.bankTransactionId
          ? normalizeBankTransactionId(dto.bankTransactionId) || null
          : null,
      };
    }

    if (dto.depositorName || dto.bankTransactionId) {
      throw invalid('USDT 입금에는 입금자명·은행 거래번호를 넣지 않아요.');
    }
    if (
      !dto.network ||
      !dto.txHash ||
      !dto.assetAmount ||
      !dto.exchangeRate ||
      !dto.fromAddress?.trim() ||
      !dto.toAddress?.trim()
    ) {
      throw invalid(
        'USDT 입금은 네트워크·TXID·수량·환율·송신/수신 주소가 필요해요.',
      );
    }
    const krwAmount = usdtToKrw(dto.assetAmount, dto.exchangeRate);
    if (BigInt(krwAmount) <= 0n) {
      throw invalid('원화 환산 금액이 0원이에요. 수량과 환율을 확인해 주세요.');
    }
    if (dto.krwAmount && dto.krwAmount !== krwAmount) {
      throw invalid(
        `원화 환산 금액이 수량 × 환율(${krwAmount}원, 원 미만 버림)과 달라요.`,
      );
    }
    return {
      krwAmount,
      network: dto.network,
      txHash: normalizeTxHash(dto.txHash),
      eventIndex: dto.eventIndex ?? 0,
      assetAmount: dto.assetAmount,
      fromAddress: dto.fromAddress.trim(),
      toAddress: dto.toAddress.trim(),
      exchangeRate: dto.exchangeRate,
      depositorName: null,
      bankTransactionId: null,
    };
  }

  private async findByIdempotencyKey(
    partnerId: string,
    key: string,
    requestHash: string,
  ): Promise<PartnerSettlementDepositDetailResponseDto | null> {
    const existing = await this.depositRepository.findOne({
      where: { idempotencyKey: key },
    });
    if (!existing) {
      return null;
    }
    // 도입 전 행(requestHash null)은 업체만 맞으면 예전처럼 돌려준다
    const isSameRequest =
      existing.requestHash === null || existing.requestHash === requestHash;
    if (existing.partnerId !== partnerId || !isSameRequest) {
      throw PartnerDomainException.settlementIdempotencyConflict();
    }
    return this.getDetail(partnerId, existing.id);
  }

  private async lockDeposit(
    manager: EntityManager,
    partnerId: string,
    depositId: string,
  ): Promise<PartnerSettlementDepositEntity> {
    const deposit = await manager
      .getRepository(PartnerSettlementDepositEntity)
      .createQueryBuilder('deposit')
      .setLock('pessimistic_write')
      .where('deposit.id = :depositId', { depositId })
      .andWhere('deposit.partnerId = :partnerId', { partnerId })
      .getOne();
    if (!deposit) {
      throw PartnerDomainException.settlementDepositNotFound();
    }
    return deposit;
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
