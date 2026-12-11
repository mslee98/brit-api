/**
 * D11 (AD-7 A): 어드민 업체 수수료 발생 내역 — 포털과 같은 조회 로직을 실제 SQL로 검증한다.
 */
import { DataSource } from 'typeorm';

import { PartnerExchangeStatus } from '../../../src/modules/partners/domain/enums/partner-exchange-status.enum';
import { PartnerExchangeType } from '../../../src/modules/partners/domain/enums/partner-exchange-type.enum';
import { PartnerFeeAccrualStatus } from '../../../src/modules/partners/domain/enums/partner-fee-accrual-status.enum';
import { PartnerFeeTarget } from '../../../src/modules/partners/domain/enums/partner-fee-target.enum';
import { PartnerAssetEntity } from '../../../src/modules/partners/infrastructure/entities/partner-asset.entity';
import { PartnerExchangeEntity } from '../../../src/modules/partners/infrastructure/entities/partner-exchange.entity';
import { PartnerFeeAccrualEntity } from '../../../src/modules/partners/infrastructure/entities/partner-fee-accrual.entity';
import { PartnerFeePolicyEntity } from '../../../src/modules/partners/infrastructure/entities/partner-fee-policy.entity';
import { PartnerEntity } from '../../../src/modules/partners/infrastructure/entities/partner.entity';
import { PartnerCoinService } from '../../../src/modules/partners/partner-coin.service';
import { PartnerFeePoliciesService } from '../../../src/modules/partners/partner-fee-policies.service';
import { SearchPartnerFeeAccrualsDto } from '../../../src/modules/partners/dto/search-partner-fee-accruals.dto';
import { PartnerPortalService } from '../../../src/modules/partners/partner-portal.service';
import { PartnerSettlementStatementsService } from '../../../src/modules/partners/partner-settlement-statements.service';
import {
  seedDashboardAccrual,
  seedDashboardExchange,
  seedDashboardPolicy,
} from '../setup/dashboard-fixtures';
import { RedeemFixture, seedRedeemFixture } from '../setup/fixtures';
import {
  destroySharedIntegrationDataSource,
  resetIntegrationDb,
} from '../setup/harness';

function createPortalService(ds: DataSource): PartnerPortalService {
  // 목록 조회는 Repository만 쓴다. 다른 서비스는 호출되지 않는다.
  return new PartnerPortalService(
    ds.getRepository(PartnerEntity),
    ds.getRepository(PartnerExchangeEntity),
    ds.getRepository(PartnerFeeAccrualEntity),
    ds.getRepository(PartnerFeePolicyEntity),
    ds.getRepository(PartnerAssetEntity),
    {} as PartnerFeePoliciesService,
    {} as PartnerCoinService,
    ds,
    {} as PartnerSettlementStatementsService,
  );
}

function query(
  input: Partial<SearchPartnerFeeAccrualsDto> = {},
): SearchPartnerFeeAccrualsDto {
  return { page: 1, size: 20, ...input };
}

async function seedAccrual(
  ds: DataSource,
  fixture: RedeemFixture,
  policy: PartnerFeePolicyEntity,
  input: {
    type: PartnerExchangeType;
    at: string;
    fee: string;
    status: PartnerFeeAccrualStatus;
  },
): Promise<PartnerExchangeEntity> {
  const exchange = await seedDashboardExchange(ds, fixture, {
    type: input.type,
    amount: '100000',
    status: PartnerExchangeStatus.COMPLETED,
    at: new Date(input.at),
  });
  await seedDashboardAccrual(ds, exchange, policy, input.fee, input.status);
  return exchange;
}

describe('D11 어드민 업체 수수료 발생 내역 (실제 SQL)', () => {
  afterAll(async () => {
    await destroySharedIntegrationDataSource();
  });

  it('이 업체 것만 최신순으로 주고, 종류·상태·기간으로 거른다', async () => {
    const ds = await resetIntegrationDb();
    const shop = await seedRedeemFixture(ds);
    const other = await seedRedeemFixture(ds);
    const policy = await seedDashboardPolicy(ds, shop, {
      feeTarget: PartnerFeeTarget.ALL,
      feeRateBps: 100,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });
    const otherPolicy = await seedDashboardPolicy(ds, other, {
      feeTarget: PartnerFeeTarget.ALL,
      feeRateBps: 100,
      effectiveFrom: '2026-01-01T00:00:00.000Z',
    });

    const oldCharge = await seedAccrual(ds, shop, policy, {
      type: PartnerExchangeType.CHARGE,
      at: '2026-12-01T01:00:00.000Z',
      fee: '1000',
      status: PartnerFeeAccrualStatus.SETTLED,
    });
    const midRedeem = await seedAccrual(ds, shop, policy, {
      type: PartnerExchangeType.REDEEM,
      at: '2026-12-05T01:00:00.000Z',
      fee: '2000',
      status: PartnerFeeAccrualStatus.ACCRUED,
    });
    const newCharge = await seedAccrual(ds, shop, policy, {
      type: PartnerExchangeType.CHARGE,
      at: '2026-12-09T01:00:00.000Z',
      fee: '3000',
      status: PartnerFeeAccrualStatus.ACCRUED,
    });
    await seedAccrual(ds, other, otherPolicy, {
      type: PartnerExchangeType.CHARGE,
      at: '2026-12-09T02:00:00.000Z',
      fee: '9999',
      status: PartnerFeeAccrualStatus.ACCRUED,
    });

    const service = createPortalService(ds);
    const partnerId = shop.partner.id;

    const all = await service.listFeeAccruals(partnerId, query());
    expect(all.items.map((item) => item.partnerExchangeId)).toEqual([
      newCharge.id,
      midRedeem.id,
      oldCharge.id,
    ]);
    expect(all.items[0]).toMatchObject({
      exchangeNumber: newCharge.exchangeNumber,
      totalFeeAmount: '3000',
      status: PartnerFeeAccrualStatus.ACCRUED,
    });
    expect(all.pagination.totalItems).toBe(3);

    const accrued = await service.listFeeAccruals(
      partnerId,
      query({
        status: PartnerFeeAccrualStatus.ACCRUED,
      }),
    );
    expect(accrued.items.map((item) => item.partnerExchangeId)).toEqual([
      newCharge.id,
      midRedeem.id,
    ]);

    const charges = await service.listFeeAccruals(
      partnerId,
      query({
        exchangeType: PartnerExchangeType.CHARGE,
      }),
    );
    expect(charges.items.map((item) => item.partnerExchangeId)).toEqual([
      newCharge.id,
      oldCharge.id,
    ]);

    // to는 미포함 — 끝 경계에 걸린 건은 빠진다.
    const ranged = await service.listFeeAccruals(
      partnerId,
      query({
        from: '2026-12-02T00:00:00.000Z',
        to: '2026-12-09T01:00:00.000Z',
      }),
    );
    expect(ranged.items.map((item) => item.partnerExchangeId)).toEqual([
      midRedeem.id,
    ]);

    const secondPage = await service.listFeeAccruals(
      partnerId,
      query({
        page: 2,
        size: 2,
      }),
    );
    expect(secondPage.items.map((item) => item.partnerExchangeId)).toEqual([
      oldCharge.id,
    ]);
    expect(secondPage.pagination).toMatchObject({
      page: 2,
      size: 2,
      totalItems: 3,
      totalPages: 2,
    });
  });

  it('없는 업체는 PARTNER_NOT_FOUND', async () => {
    const ds = await resetIntegrationDb();
    const service = createPortalService(ds);
    await expect(
      service.listFeeAccruals('00000000-0000-4000-8000-000000000000', query()),
    ).rejects.toMatchObject({ response: { code: 'PARTNER_NOT_FOUND' } });
  });
});
