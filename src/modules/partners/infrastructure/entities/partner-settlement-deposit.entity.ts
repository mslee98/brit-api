import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { PartnerSettlementDepositMethod } from '../../domain/enums/partner-settlement-deposit-method.enum';
import { PartnerSettlementDepositSource } from '../../domain/enums/partner-settlement-deposit-source.enum';
import { PartnerSettlementDepositStatus } from '../../domain/enums/partner-settlement-deposit-status.enum';
import { UsdtNetwork } from '../../domain/enums/usdt-network.enum';
import { PartnerEntity } from './partner.entity';
import { UserEntity } from '../../../users/infrastructure/entities/user.entity';

/**
 * partner_settlement_deposits — 실제로 받은 돈 (정산서와 별도).
 * 원화 인정액(`krw_amount`)과 실제 받은 자산(USDT 수량·환율)을 따로 보존한다.
 * 같은 체인 Transfer(네트워크·TXID·이벤트)는 취소되지 않은 한 한 번만 등록된다.
 */
@Entity({ name: 'partner_settlement_deposits' })
@Index('ux_partner_settlement_deposits_number', ['depositNumber'], {
  unique: true,
})
@Index('ux_partner_settlement_deposits_idempotency', ['idempotencyKey'], {
  unique: true,
})
/** 같은 체인 Transfer는 한 번만 — `tx_hash`는 서버가 소문자·`0x` 없는 형태로 저장한다 */
@Index(
  'ux_partner_settlement_deposits_chain_transfer',
  ['network', 'txHash', 'eventIndex'],
  { unique: true, where: `"method" = 'USDT' AND "status" <> 'CANCELED'` },
)
/** 같은 은행 거래는 업체와 관계없이 한 번만 — 서버가 공백 제거·대문자로 저장한다 */
@Index('ux_partner_settlement_deposits_bank_tx', ['bankTransactionId'], {
  unique: true,
  where: `"bank_transaction_id" IS NOT NULL AND "status" <> 'CANCELED'`,
})
@Index('ix_partner_settlement_deposits_partner_deposited', [
  'partnerId',
  'depositedAt',
])
@Check(
  'ck_partner_settlement_deposits_method',
  `"method" IN ('USDT', 'BANK_TRANSFER')`,
)
@Check(
  'ck_partner_settlement_deposits_source',
  `"source" IN ('MANUAL', 'BANK_API', 'CHAIN_API')`,
)
@Check(
  'ck_partner_settlement_deposits_status',
  `"status" IN ('CONFIRMED', 'CANCELED')`,
)
@Check(
  'ck_partner_settlement_deposits_network',
  `"network" IS NULL OR "network" IN ('TRON_TRC20', 'ETHEREUM_ERC20', 'BSC_BEP20', 'POLYGON')`,
)
@Check(
  'ck_partner_settlement_deposits_method_fields',
  `( "method" = 'USDT' AND "network" IS NOT NULL AND "tx_hash" IS NOT NULL AND "event_index" >= 0 AND "asset_amount" > 0 AND "exchange_rate" > 0 AND "from_address" IS NOT NULL AND "to_address" IS NOT NULL AND "depositor_name" IS NULL AND "bank_transaction_id" IS NULL ) OR ( "method" = 'BANK_TRANSFER' AND "depositor_name" IS NOT NULL AND "network" IS NULL AND "tx_hash" IS NULL AND "event_index" IS NULL AND "asset_amount" IS NULL AND "exchange_rate" IS NULL AND "from_address" IS NULL AND "to_address" IS NULL )`,
)
@Check(
  'ck_partner_settlement_deposits_amounts',
  `"krw_amount" > 0 AND "allocated_krw_amount" >= 0 AND "refunded_krw_amount" >= 0 AND "allocated_krw_amount" + "refunded_krw_amount" <= "krw_amount"`,
)
export class PartnerSettlementDepositEntity {
  @PrimaryGeneratedColumn('uuid', { name: 'id' })
  id!: string;

  @Column({ type: 'varchar', length: 40, name: 'deposit_number' })
  depositNumber!: string;

  @Column({ type: 'uuid', name: 'partner_id' })
  partnerId!: string;

  @Column({ type: 'varchar', length: 20, name: 'method' })
  method!: PartnerSettlementDepositMethod;

  @Column({
    type: 'varchar',
    length: 20,
    name: 'source',
    default: PartnerSettlementDepositSource.MANUAL,
  })
  source!: PartnerSettlementDepositSource;

  /** 외부 연동 시 원천 식별자 (MVP 수동 등록은 null) */
  @Column({
    type: 'varchar',
    length: 200,
    name: 'external_reference',
    nullable: true,
  })
  externalReference!: string | null;

  /** 정산에 인정하는 원화 금액 */
  @Column({ type: 'bigint', name: 'krw_amount' })
  krwAmount!: string;

  @Column({ type: 'timestamptz', name: 'deposited_at' })
  depositedAt!: Date;

  // ── USDT ─────────────────────────────
  @Column({ type: 'varchar', length: 30, name: 'network', nullable: true })
  network!: UsdtNetwork | null;

  @Column({ type: 'varchar', length: 120, name: 'tx_hash', nullable: true })
  txHash!: string | null;

  /** 한 트랜잭션 안 Transfer 이벤트 위치 (log index) */
  @Column({ type: 'int', name: 'event_index', nullable: true })
  eventIndex!: number | null;

  /** 실제 받은 USDT 수량 (소수 6자리, 문자열) */
  @Column({
    type: 'numeric',
    precision: 38,
    scale: 6,
    name: 'asset_amount',
    nullable: true,
  })
  assetAmount!: string | null;

  @Column({
    type: 'varchar',
    length: 120,
    name: 'from_address',
    nullable: true,
  })
  fromAddress!: string | null;

  @Column({ type: 'varchar', length: 120, name: 'to_address', nullable: true })
  toAddress!: string | null;

  /** 적용 환율 (1 USDT당 원) */
  @Column({
    type: 'numeric',
    precision: 18,
    scale: 4,
    name: 'exchange_rate',
    nullable: true,
  })
  exchangeRate!: string | null;

  // ── 계좌이체 ──────────────────────────
  @Column({
    type: 'varchar',
    length: 100,
    name: 'depositor_name',
    nullable: true,
  })
  depositorName!: string | null;

  @Column({
    type: 'varchar',
    length: 100,
    name: 'bank_transaction_id',
    nullable: true,
  })
  bankTransactionId!: string | null;

  @Column({ type: 'text', name: 'memo', nullable: true })
  memo!: string | null;

  @Column({ type: 'varchar', length: 20, name: 'status' })
  status!: PartnerSettlementDepositStatus;

  /** 유효 배분 합 (캐시) */
  @Column({ type: 'bigint', name: 'allocated_krw_amount', default: 0 })
  allocatedKrwAmount!: string;

  /** 실제로 돌려준 금액 기록 합 — 입금 확인 취소와 별개 */
  @Column({ type: 'bigint', name: 'refunded_krw_amount', default: 0 })
  refundedKrwAmount!: string;

  @Column({ type: 'varchar', length: 100, name: 'idempotency_key' })
  idempotencyKey!: string;

  /** 같은 키 재요청 내용 비교용 sha256 — 도입 전 행은 null */
  @Column({ type: 'varchar', length: 64, name: 'request_hash', nullable: true })
  requestHash!: string | null;

  @Column({ type: 'uuid', name: 'recorded_by_user_id' })
  recordedByUserId!: string;

  @Column({ type: 'timestamptz', name: 'canceled_at', nullable: true })
  canceledAt!: Date | null;

  @Column({ type: 'uuid', name: 'canceled_by_user_id', nullable: true })
  canceledByUserId!: string | null;

  @Column({ type: 'text', name: 'cancel_reason', nullable: true })
  cancelReason!: string | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;

  // 외래키 — 마이그레이션과 같은 이름으로 선언해 synchronize가 지우지 않게 한다 (조회에는 쓰지 않는다)
  @ManyToOne(() => PartnerEntity, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({
    name: 'partner_id',
    foreignKeyConstraintName: 'FK_partner_settlement_deposits_partner',
  })
  partner!: PartnerEntity;

  @ManyToOne(() => UserEntity, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({
    name: 'recorded_by_user_id',
    foreignKeyConstraintName: 'FK_partner_settlement_deposits_recorded_by',
  })
  recordedByUser!: UserEntity;

  @ManyToOne(() => UserEntity, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({
    name: 'canceled_by_user_id',
    foreignKeyConstraintName: 'FK_partner_settlement_deposits_canceled_by',
  })
  canceledByUser!: UserEntity | null;
}
