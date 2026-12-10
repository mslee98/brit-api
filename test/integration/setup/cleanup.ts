import { DataSource } from 'typeorm';

import { assertIntegrationDatabaseName } from './env';

/**
 * FK 순서 고려한 truncate 화이트리스트.
 * 개발 DB 보호: 시작 시 DB명 assert + 허용 테이블만.
 */
const TRUNCATE_TABLES = [
  'partner_settlement_events',
  'partner_settlement_allocations',
  'partner_settlement_deposit_files',
  'partner_settlement_deposits',
  'partner_settlement_statement_items',
  'partner_settlement_statements',
  'partner_settlement_policies',
  'partner_exchange_ops_notes',
  'partner_webhook_deliveries',
  'partner_exchange_attempts',
  'partner_exchange_events',
  'partner_exchange_jobs',
  'partner_exchange_coin_lots',
  'partner_fee_accruals',
  'partner_payment_intents',
  'partner_exchanges',
  'partner_coin_ledger_entries',
  'partner_coin_wallets',
  'partner_link_sessions',
  'user_partner_links',
  'partner_fee_policies',
  'partner_assets',
  'partner_client_origins',
  'partner_client_scopes',
  'partner_client_secrets',
  'partner_clients',
  'partner_members',
  'partners',
  'user_notification_preferences',
  'notification_outbox',
  'notification_recipients',
  'notification_events',
  'user_push_subscriptions',
  'user_coin_lots',
  'coin_ledger_entries',
  'coin_purchases',
  'user_coin_wallets',
  'user_sessions',
  'user_bank_account_reviews',
  'user_bank_accounts',
  'user_approval_reviews',
  'user_consents',
  'user_roles',
  'user_profiles',
  'admin_profiles',
  'audit_logs',
  'users',
] as const;

export async function truncateIntegrationTables(ds: DataSource): Promise<void> {
  assertIntegrationDatabaseName(ds.options.database as string);
  const list = TRUNCATE_TABLES.map((t) => `"${t}"`).join(', ');
  await ds.query(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}
