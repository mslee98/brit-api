import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';

import { CoinService } from '../coins/coin.service';
import { addAmount } from '../coins/utils/coin-amount.util';
import { BuyOrderStatus } from '../orders/domain/enums/buy-order-status.enum';
import { SellOrderStatus } from '../orders/domain/enums/sell-order-status.enum';
import { deriveSellOrderStatus } from '../orders/utils/sell-order-status.util';
import { BuyOrderEntity } from '../orders/infrastructure/entities/buy-order.entity';
import { SellOrderCoinLotEntity } from '../orders/infrastructure/entities/sell-order-coin-lot.entity';
import { SellOrderEntity } from '../orders/infrastructure/entities/sell-order.entity';
import { TradeRequestOrigin } from './domain/enums/trade-request-origin.enum';
import { TradeRequestEntity } from './infrastructure/entities/trade-request.entity';

/**
 * TradeRequest Soft-lock 해제.
 * Reject / Cancel / Expire가 동일하게 호출. Idempotent.
 * BuyOrder: MATCHING 출처는 MATCHING 복귀, MARKET 출처는 CANCELLED.
 * 전제: Request는 이미 종료 상태(REJECTED|CANCELLED_BY_BUYER|EXPIRED)로 저장된 뒤.
 *
 * B6: Sell이 이미 CANCELLED면 remaining/OPEN으로 부활시키지 않고
 * reserved→cancelled + 지갑 unlock만 한다 (지갑 재lock 없는 이중사용 방지).
 */
@Injectable()
export class TradeRequestReservationService {
  constructor(private readonly coinService: CoinService) {}

  async release(
    manager: EntityManager,
    request: TradeRequestEntity,
  ): Promise<void> {
    const amount = BigInt(request.requestedCoinAmount);
    const sellOrder = await manager.getRepository(SellOrderEntity).findOne({
      where: { id: request.sellOrderId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!sellOrder) {
      return;
    }

    const reserved = BigInt(sellOrder.reservedCoinAmount);
    if (reserved >= amount) {
      const nextReserved = reserved - amount;
      sellOrder.reservedCoinAmount = nextReserved.toString();

      const isCancelled =
        sellOrder.status === SellOrderStatus.CANCELLED ||
        sellOrder.cancelledAt != null;

      if (isCancelled) {
        sellOrder.cancelledCoinAmount = addAmount(
          sellOrder.cancelledCoinAmount ?? '0',
          amount.toString(),
        );
        // status·remaining 유지 (CANCELLED / remaining 보통 0)
        await this.unlockReservedOnCancelledSell(
          manager,
          sellOrder,
          amount.toString(),
        );
      } else {
        const remaining = BigInt(sellOrder.remainingCoinAmount);
        const nextRemaining = remaining + amount;
        sellOrder.remainingCoinAmount = nextRemaining.toString();
        sellOrder.status = deriveSellOrderStatus(nextRemaining, nextReserved);
      }
      await manager.getRepository(SellOrderEntity).save(sellOrder);
    }

    const buyOrder = await manager.getRepository(BuyOrderEntity).findOne({
      where: { id: request.buyOrderId },
      lock: { mode: 'pessimistic_write' },
    });
    if (buyOrder && buyOrder.status === BuyOrderStatus.REQUEST_PENDING) {
      if (request.origin === TradeRequestOrigin.MARKET) {
        buyOrder.status = BuyOrderStatus.CANCELLED;
        buyOrder.cancelledAt = new Date();
      } else {
        buyOrder.status = BuyOrderStatus.MATCHING;
      }
      await manager.getRepository(BuyOrderEntity).save(buyOrder);
    }
  }

  /** CANCELLED Sell의 soft-lock 해제 — Trade 취소 시 CANCELLED 분기와 동일하게 지갑 unlock */
  private async unlockReservedOnCancelledSell(
    manager: EntityManager,
    sellOrder: SellOrderEntity,
    amount: string,
  ): Promise<void> {
    const allocRepository = manager.getRepository(SellOrderCoinLotEntity);
    const allocations = await allocRepository.find({
      where: { sellOrderId: sellOrder.id },
      order: { createdAt: 'ASC', coinLotId: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });

    const releaseTargets = allocations.map((row) => {
      const available = (
        BigInt(row.lockedAmount) -
        BigInt(row.consumedAmount) -
        BigInt(row.releasedAmount)
      ).toString();
      return {
        coinLotId: row.coinLotId,
        availableToRelease: available,
        entity: row,
      };
    });

    const released = await this.coinService.releaseSellableInTransaction(
      manager,
      {
        userId: sellOrder.sellerUserId,
        amount,
        allocations: releaseTargets.map((t) => ({
          coinLotId: t.coinLotId,
          availableToRelease: t.availableToRelease,
        })),
        referenceType: 'SELL_ORDER',
        referenceId: sellOrder.id,
        description: null,
      },
    );

    const releasedByLot = new Map(
      released.map((r) => [r.coinLotId, r.releasedAmount]),
    );
    for (const target of releaseTargets) {
      const releasedAmount = releasedByLot.get(target.coinLotId);
      if (!releasedAmount) {
        continue;
      }
      target.entity.releasedAmount = addAmount(
        target.entity.releasedAmount,
        releasedAmount,
      );
      await allocRepository.save(target.entity);
    }
  }
}
