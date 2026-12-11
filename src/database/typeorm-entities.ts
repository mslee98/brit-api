import { UserSessionEntity } from '../modules/auth/infrastructure/entities/user-session.entity';
import { AdminProfileEntity } from '../modules/admins/infrastructure/entities/admin-profile.entity';
import { AuditLogEntity } from '../modules/admins/infrastructure/entities/audit-log.entity';
import { BankEntity } from '../modules/banks/infrastructure/entities/bank.entity';
import { CoinLedgerEntryEntity } from '../modules/coins/infrastructure/entities/coin-ledger-entry.entity';
import { CoinPurchaseEntity } from '../modules/coins/infrastructure/entities/coin-purchase.entity';
import { AdminCoinAdjustmentRequestEntity } from '../modules/coins/infrastructure/entities/admin-coin-adjustment-request.entity';
import { UserCoinLotEntity } from '../modules/coins/infrastructure/entities/user-coin-lot.entity';
import { UserCoinWalletEntity } from '../modules/coins/infrastructure/entities/user-coin-wallet.entity';
import { NotificationEventEntity } from '../modules/notifications/infrastructure/entities/notification-event.entity';
import { NotificationOutboxEntity } from '../modules/notifications/infrastructure/entities/notification-outbox.entity';
import { NotificationRecipientEntity } from '../modules/notifications/infrastructure/entities/notification-recipient.entity';
import { UserNotificationPreferencesEntity } from '../modules/notifications/infrastructure/entities/user-notification-preferences.entity';
import { UserPushSubscriptionEntity } from '../modules/notifications/infrastructure/entities/user-push-subscription.entity';
import { MatchingAttemptEntity } from '../modules/matching/infrastructure/entities/matching-attempt.entity';
import { TradeRequestEntity } from '../modules/matching/infrastructure/entities/trade-request.entity';
import { BuyOrderEntity } from '../modules/orders/infrastructure/entities/buy-order.entity';
import { MatchingPolicyEntity } from '../modules/orders/infrastructure/entities/matching-policy.entity';
import { OrderNumberSequenceEntity } from '../modules/orders/infrastructure/entities/order-number-sequence.entity';
import { SellOrderCoinLotEntity } from '../modules/orders/infrastructure/entities/sell-order-coin-lot.entity';
import { SellOrderEntity } from '../modules/orders/infrastructure/entities/sell-order.entity';
import { SupportConversationEntity } from '../modules/support/infrastructure/entities/support-conversation.entity';
import { SupportMessageEntity } from '../modules/support/infrastructure/entities/support-message.entity';
import { TradeCoinLotEntity } from '../modules/trades/infrastructure/entities/trade-coin-lot.entity';
import { TradeDisputeActionEntity } from '../modules/trades/infrastructure/entities/trade-dispute-action.entity';
import { TradeDisputeEntity } from '../modules/trades/infrastructure/entities/trade-dispute.entity';
import { TradeEventEntity } from '../modules/trades/infrastructure/entities/trade-event.entity';
import { TradeEntity } from '../modules/trades/infrastructure/entities/trade.entity';
import { UserApprovalReviewEntity } from '../modules/users/infrastructure/entities/user-approval-review.entity';
import { UserBankAccountReviewEntity } from '../modules/users/infrastructure/entities/user-bank-account-review.entity';
import { UserBankAccountEntity } from '../modules/users/infrastructure/entities/user-bank-account.entity';
import { UserConsentEntity } from '../modules/users/infrastructure/entities/user-consent.entity';
import { UserProfileEntity } from '../modules/users/infrastructure/entities/user-profile.entity';
import { UserRoleEntity } from '../modules/users/infrastructure/entities/user-role.entity';
import { UserEntity } from '../modules/users/infrastructure/entities/user.entity';
import { PartnerAssetEntity } from '../modules/partners/infrastructure/entities/partner-asset.entity';
import { PartnerClientOriginEntity } from '../modules/partners/infrastructure/entities/partner-client-origin.entity';
import { PartnerClientScopeEntity } from '../modules/partners/infrastructure/entities/partner-client-scope.entity';
import { PartnerClientSecretEntity } from '../modules/partners/infrastructure/entities/partner-client-secret.entity';
import { PartnerClientEntity } from '../modules/partners/infrastructure/entities/partner-client.entity';
import { PartnerCoinLedgerEntryEntity } from '../modules/partners/infrastructure/entities/partner-coin-ledger-entry.entity';
import { PartnerCoinWalletEntity } from '../modules/partners/infrastructure/entities/partner-coin-wallet.entity';
import { PartnerExchangeAttemptEntity } from '../modules/partners/infrastructure/entities/partner-exchange-attempt.entity';
import { PartnerExchangeCoinLotEntity } from '../modules/partners/infrastructure/entities/partner-exchange-coin-lot.entity';
import { PartnerExchangeEntity } from '../modules/partners/infrastructure/entities/partner-exchange.entity';
import { PartnerExchangeEventEntity } from '../modules/partners/infrastructure/entities/partner-exchange-event.entity';
import { PartnerExchangeJobEntity } from '../modules/partners/infrastructure/entities/partner-exchange-job.entity';
import { PartnerPaymentIntentEntity } from '../modules/partners/infrastructure/entities/partner-payment-intent.entity';
import { PartnerExchangeOpsNoteEntity } from '../modules/partners/infrastructure/entities/partner-exchange-ops-note.entity';
import { PartnerWebhookDeliveryEntity } from '../modules/partners/infrastructure/entities/partner-webhook-delivery.entity';
import { PartnerFeeAccrualEntity } from '../modules/partners/infrastructure/entities/partner-fee-accrual.entity';
import { PartnerSettlementPolicyEntity } from '../modules/partners/infrastructure/entities/partner-settlement-policy.entity';
import { PartnerSettlementStatementEntity } from '../modules/partners/infrastructure/entities/partner-settlement-statement.entity';
import { PartnerSettlementStatementItemEntity } from '../modules/partners/infrastructure/entities/partner-settlement-statement-item.entity';
import { PartnerSettlementDepositEntity } from '../modules/partners/infrastructure/entities/partner-settlement-deposit.entity';
import { PartnerSettlementDepositFileEntity } from '../modules/partners/infrastructure/entities/partner-settlement-deposit-file.entity';
import { PartnerSettlementRefundEntity } from '../modules/partners/infrastructure/entities/partner-settlement-refund.entity';
import { PartnerSettlementAllocationEntity } from '../modules/partners/infrastructure/entities/partner-settlement-allocation.entity';
import { PartnerSettlementEventEntity } from '../modules/partners/infrastructure/entities/partner-settlement-event.entity';
import { PartnerFeePolicyEntity } from '../modules/partners/infrastructure/entities/partner-fee-policy.entity';
import { PartnerMemberEntity } from '../modules/partners/infrastructure/entities/partner-member.entity';
import { PartnerEntity } from '../modules/partners/infrastructure/entities/partner.entity';
import { PartnerLinkSessionEntity } from '../modules/partners/infrastructure/entities/partner-link-session.entity';
import { UserPartnerLinkEntity } from '../modules/partners/infrastructure/entities/user-partner-link.entity';

/** TypeORM DataSource / Nest DatabaseModule 공통 엔티티 목록 */
export const TYPEORM_ENTITIES = [
  UserEntity,
  UserProfileEntity,
  UserRoleEntity,
  UserBankAccountEntity,
  UserConsentEntity,
  UserApprovalReviewEntity,
  UserBankAccountReviewEntity,
  UserCoinWalletEntity,
  UserCoinLotEntity,
  CoinLedgerEntryEntity,
  CoinPurchaseEntity,
  AdminCoinAdjustmentRequestEntity,
  AuditLogEntity,
  AdminProfileEntity,
  UserSessionEntity,
  BankEntity,
  NotificationEventEntity,
  NotificationRecipientEntity,
  NotificationOutboxEntity,
  UserPushSubscriptionEntity,
  UserNotificationPreferencesEntity,
  MatchingPolicyEntity,
  OrderNumberSequenceEntity,
  BuyOrderEntity,
  SellOrderEntity,
  SellOrderCoinLotEntity,
  TradeEntity,
  TradeCoinLotEntity,
  TradeEventEntity,
  TradeDisputeEntity,
  TradeDisputeActionEntity,
  SupportConversationEntity,
  SupportMessageEntity,
  MatchingAttemptEntity,
  TradeRequestEntity,
  PartnerEntity,
  PartnerMemberEntity,
  PartnerClientEntity,
  PartnerClientSecretEntity,
  PartnerClientScopeEntity,
  PartnerClientOriginEntity,
  UserPartnerLinkEntity,
  PartnerLinkSessionEntity,
  PartnerPaymentIntentEntity,
  PartnerAssetEntity,
  PartnerExchangeEntity,
  PartnerExchangeCoinLotEntity,
  PartnerExchangeAttemptEntity,
  PartnerExchangeEventEntity,
  PartnerExchangeJobEntity,
  PartnerWebhookDeliveryEntity,
  PartnerExchangeOpsNoteEntity,
  PartnerFeePolicyEntity,
  PartnerFeeAccrualEntity,
  PartnerSettlementPolicyEntity,
  PartnerSettlementStatementEntity,
  PartnerSettlementStatementItemEntity,
  PartnerSettlementDepositEntity,
  PartnerSettlementDepositFileEntity,
  PartnerSettlementRefundEntity,
  PartnerSettlementAllocationEntity,
  PartnerSettlementEventEntity,
  PartnerCoinWalletEntity,
  PartnerCoinLedgerEntryEntity,
];
