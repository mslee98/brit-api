import type { INestApplicationContext } from '@nestjs/common';
import type { DataSource } from 'typeorm';

import { TradeRequestRejectionReason } from '../../../modules/matching/domain/enums/trade-request-rejection-reason.enum';
import { MatchingService } from '../../../modules/matching/matching.service';
import { BuyOrderService } from '../../../modules/orders/buy-order.service';
import { SellOrderService } from '../../../modules/orders/sell-order.service';
import { SupportEscalatedTo } from '../../../modules/support/domain/enums/support-escalated-to.enum';
import { SupportService } from '../../../modules/support/support.service';
import { TradeDisputeReasonCode } from '../../../modules/trades/domain/enums/trade-dispute-reason-code.enum';
import { TradeDisputeResolution } from '../../../modules/trades/domain/enums/trade-dispute-resolution.enum';
import { TradeService } from '../../../modules/trades/trade.service';
import type { SampleContext } from './accounts';

const ONE_WEEK = "interval '7 days'";

/** 판매 주문 → 마켓에서 거래 요청. 요청 id를 돌려준다 */
async function requestTrade(
  app: INestApplicationContext,
  ctx: SampleContext,
  scenario: string,
  seller: string,
  buyer: string,
  coinAmount: string,
): Promise<{ sellOrderId: string; tradeRequestId: string }> {
  const sellOrder = await app
    .get(SellOrderService)
    .createSellOrder(
      ctx.users[seller],
      { coinAmount },
      `seed-sample-${scenario}-sell`,
    );
  const request = await app
    .get(BuyOrderService)
    .requestFromMarket(
      ctx.users[buyer],
      { sellOrderId: sellOrder.id, expectedCoinAmount: coinAmount },
      `seed-sample-${scenario}-buy`,
    );
  return { sellOrderId: sellOrder.id, tradeRequestId: request.tradeRequestId };
}

/** 요청 → 판매자 수락까지. 거래 id를 돌려준다 */
async function startTrade(
  app: INestApplicationContext,
  ctx: SampleContext,
  scenario: string,
  seller: string,
  buyer: string,
  coinAmount: string,
): Promise<string> {
  const { tradeRequestId } = await requestTrade(
    app,
    ctx,
    scenario,
    seller,
    buyer,
    coinAmount,
  );
  const accepted = await app
    .get(MatchingService)
    .acceptTradeRequest(ctx.users[seller], tradeRequestId);
  return accepted.tradeId;
}

async function disputeIdOf(
  dataSource: DataSource,
  tradeId: string,
): Promise<string> {
  const [{ id }]: Array<{ id: string }> = await dataSource.query(
    `SELECT id FROM trade_disputes WHERE trade_id = $1`,
    [tradeId],
  );
  return id;
}

/**
 * 오늘의 거래 T1~T8 · 마켓 요청 · 고객센터 상담.
 * 시나리오마다 판매자·구매자를 따로 둔다 (진행 중 주문은 사람당 1건).
 */
export async function seedLiveUserFlows(
  app: INestApplicationContext,
  dataSource: DataSource,
  ctx: SampleContext,
): Promise<void> {
  const tradeService = app.get(TradeService);
  const u = ctx.users;

  // T1 입금 대기 — 기한을 일주일 뒤로 미뤄 화면에서 오래 보이게 한다
  const t1 = await startTrade(app, ctx, 't1', 'user08', 'user07', '50000');
  await dataSource.query(
    `UPDATE trades SET buyer_payment_due_at = now() + ${ONE_WEEK} WHERE id = $1`,
    [t1],
  );

  // T2 판매자 확인 대기
  const t2 = await startTrade(app, ctx, 't2', 'user09', 'user10', '70000');
  await tradeService.reportPayment(u.user10, t2);
  await dataSource.query(
    `UPDATE trades SET seller_confirmation_due_at = now() + ${ONE_WEEK} WHERE id = $1`,
    [t2],
  );

  // T3 완료
  const t3 = await startTrade(app, ctx, 't3', 'user01', 'user04', '100000');
  await tradeService.reportPayment(u.user04, t3);
  await tradeService.confirmPayment(u.user01, t3);

  // T4 구매자 취소
  const t4 = await startTrade(app, ctx, 't4', 'user02', 'user05', '30000');
  await tradeService.cancelTrade(u.user05, t4, '입금 계좌를 잘못 골랐어요.');

  // T5 입금 시간 초과 — 기한을 지난 것으로 바꾸고 워커와 같은 처리를 부른다
  const t5 = await startTrade(app, ctx, 't5', 'user03', 'user06', '40000');
  await dataSource.query(
    `UPDATE trades SET buyer_payment_due_at = now() - interval '1 second' WHERE id = $1`,
    [t5],
  );
  await tradeService.expireDueBuyerPayments();

  // T6 구매자가 연 분쟁 (미배정) + 당사자 메시지
  const t6 = await startTrade(app, ctx, 't6', 'user11', 'user12', '80000');
  await tradeService.reportPayment(u.user12, t6);
  await tradeService.openPartyDispute(
    u.user12,
    t6,
    '입금했는데 판매자가 확인을 안 해줘요.',
  );
  const d6 = await disputeIdOf(dataSource, t6);
  await tradeService.postPartyDisputeMessage(
    u.user12,
    d6,
    '오후 2시에 이체했고 이체 확인증 있어요.',
  );
  await tradeService.postPartyDisputeMessage(
    u.user11,
    d6,
    '통장에 아직 안 들어왔어요. 은행 확인 중이에요.',
  );

  // T7 관리자가 연 분쟁 → 담당 배정 + 공개·내부 메시지
  const t7 = await startTrade(app, ctx, 't7', 'user13', 'user14', '60000');
  await tradeService.reportPayment(u.user14, t7);
  await tradeService.openDispute(ctx.sysadminId, t7, {
    reasonCode: TradeDisputeReasonCode.WRONG_AMOUNT,
    reason: '입금액이 거래 금액과 달라요.',
  });
  const d7 = await disputeIdOf(dataSource, t7);
  await tradeService.assignDispute(ctx.sysadminId, d7, ctx.adminIds.admin01);
  await tradeService.postAdminDisputeMessage(
    ctx.adminIds.admin01,
    d7,
    '입금 내역 캡처를 올려 주세요.',
    false,
  );
  await tradeService.postAdminDisputeMessage(
    ctx.adminIds.admin01,
    d7,
    '판매자 계좌 거래내역도 받아볼 것.',
    true,
  );

  // T8 분쟁 → 판결(강제 완료)
  const t8 = await startTrade(app, ctx, 't8', 'user15', 'user16', '90000');
  await tradeService.reportPayment(u.user16, t8);
  await tradeService.openPartyDispute(u.user16, t8, '판매자 응답이 없어요.');
  const d8 = await disputeIdOf(dataSource, t8);
  await tradeService.assignDispute(ctx.sysadminId, d8, ctx.adminIds.admin02);
  await tradeService.resolveDispute(ctx.adminIds.admin02, t8, {
    resolution: TradeDisputeResolution.FORCE_COMPLETE,
    reason: '입금 확인증과 은행 내역이 일치해 거래를 완료해요.',
  });

  // 마켓: 판매자 응답을 기다리는 요청 1건 · 거절된 요청 1건(판매 주문은 다시 열림)
  const pending = await requestTrade(
    app,
    ctx,
    'req-pending',
    'user17',
    'user18',
    '45000',
  );
  await dataSource.query(
    `UPDATE trade_requests SET expires_at = now() + ${ONE_WEEK} WHERE id = $1`,
    [pending.tradeRequestId],
  );
  const rejected = await requestTrade(
    app,
    ctx,
    'req-rejected',
    'user19',
    'user20',
    '55000',
  );
  await app
    .get(MatchingService)
    .rejectTradeRequest(
      u.user19,
      rejected.tradeRequestId,
      TradeRequestRejectionReason.NOT_AVAILABLE_NOW,
    );

  await seedSupportConversations(app, ctx, d7, t7);
}

/** 고객센터: 새 문의 · 배정+답변 · 운영 대기 · 보류 · 분쟁 이관 · 종료 */
async function seedSupportConversations(
  app: INestApplicationContext,
  ctx: SampleContext,
  disputeId: string,
  disputedTradeId: string,
): Promise<void> {
  const support = app.get(SupportService);
  const u = ctx.users;
  const { admin01, admin02 } = ctx.adminIds;

  const open = async (
    loginId: string,
    topic: string,
    body: string,
    tradeId?: string,
  ) => {
    const conversation = await support.openOrResumeConversation(u[loginId], {
      topic,
      tradeId,
      // 앱이 실제로 보내는 유입 값 — 거래 문의는 거래 상세, 나머지는 고객센터 홈
      source: tradeId ? 'transaction-detail' : 'support-hub',
    });
    await support.postMyMessage(u[loginId], conversation.id, { body });
    return conversation.id;
  };

  await open('user04', '충전', '충전했는데 Coin이 안 보여요.');

  const assigned = await open('user05', '계좌', '계좌 변경은 얼마나 걸려요?');
  await support.assign(admin01, assigned, admin01);
  await support.postAdminMessage(admin01, assigned, {
    body: '보통 영업일 기준 하루 안에 처리돼요.',
  });

  const waitingOps = await open(
    'user06',
    '거래',
    '거래 시간이 초과됐는데 다시 살 수 있나요?',
  );
  await support.assign(admin01, waitingOps, admin02);
  await support.postAdminMessage(admin02, waitingOps, {
    body: '구매 주문은 자동으로 다시 매칭돼요. 앱에서 확인해 주세요.',
  });
  await support.postMyMessage(u.user06, waitingOps, {
    body: '앱에서 안 보여서요. 한 번 더 봐주세요.',
  });

  const held = await open('user07', '계정', '본인인증 정보를 바꾸고 싶어요.');
  await support.assign(admin01, held, admin01);
  await support.hold(held);

  const escalated = await open(
    'user14',
    '분쟁',
    '분쟁이 열렸는데 언제 결과가 나와요?',
    disputedTradeId,
  );
  await support.assign(admin01, escalated, admin01);
  await support.escalate(escalated, {
    target: SupportEscalatedTo.DISPUTE,
    disputeId,
  });

  const closed = await open('user10', '기타', '수수료가 얼마예요?');
  await support.assign(admin02, closed, admin02);
  await support.postAdminMessage(admin02, closed, {
    body: '회원 간 거래 수수료는 없어요.',
  });
  await support.close(closed);
}
