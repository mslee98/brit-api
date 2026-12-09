import { BadRequestException } from '@nestjs/common';
import type { DataSource, Repository } from 'typeorm';

import type { AuditLogService } from '../admins/audit-log.service';
import { PartnerFeeTarget } from './domain/enums/partner-fee-target.enum';
import type { CreatePartnerFeePolicyDto } from './dto/create-partner-fee-policy.dto';
import type { PartnerEntity } from './infrastructure/entities/partner.entity';
import type { PartnerFeePolicyEntity } from './infrastructure/entities/partner-fee-policy.entity';
import { PartnerFeePoliciesService } from './partner-fee-policies.service';

function createService() {
  const partnerRepository = {
    findOne: jest.fn().mockResolvedValue({ id: 'partner-1' }),
  } as unknown as Repository<PartnerEntity>;
  const transaction = jest.fn();
  const service = new PartnerFeePoliciesService(
    {} as Repository<PartnerFeePolicyEntity>,
    partnerRepository,
    {} as AuditLogService,
    { transaction } as unknown as DataSource,
  );
  return { service, transaction };
}

function dto(
  overrides: Partial<CreatePartnerFeePolicyDto>,
): CreatePartnerFeePolicyDto {
  return {
    feeTarget: PartnerFeeTarget.CHARGE,
    feeRateBps: 0,
    effectiveFrom: '2026-12-10T00:00:00.000Z',
    reason: '연말 프로모션',
    ...overrides,
  };
}

async function errorCodeOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof BadRequestException) {
      return (error.getResponse() as { code?: string }).code;
    }
    throw error;
  }
  return null;
}

describe('PartnerFeePoliciesService.create — D-16 0% 요율', () => {
  it('종료 시각 없는 0% · 고정 0원 정책은 PARTNER_FEE_POLICY_ZERO_RATE_REQUIRES_END로 막고 저장하지 않는다', async () => {
    const { service, transaction } = createService();

    await expect(
      errorCodeOf(service.create('admin-1', 'partner-1', dto({}), null)),
    ).resolves.toBe('PARTNER_FEE_POLICY_ZERO_RATE_REQUIRES_END');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('종료 시각이 있는 0% 프로모션은 저장으로 넘어간다', async () => {
    const { service, transaction } = createService();
    transaction.mockResolvedValue({});

    await service.create(
      'admin-1',
      'partner-1',
      dto({ effectiveTo: '2026-12-31T15:00:00.000Z' }),
      null,
    );
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('0%여도 고정 수수료가 있으면 계약으로 등록할 수 있다', async () => {
    const { service, transaction } = createService();
    transaction.mockResolvedValue({});

    await service.create(
      'admin-1',
      'partner-1',
      dto({ fixedFeeAmount: 10 }),
      null,
    );
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
