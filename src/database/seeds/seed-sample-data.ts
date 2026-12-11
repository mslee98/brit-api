import { connect } from 'node:net';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { SchedulerRegistry } from '@nestjs/schedule';

import { AppModule } from '../../app.module';
import {
  hashSecret,
  hashTransactionPin,
} from '../../common/utils/password.util';
import dataSource from '../data-source';
import {
  createAdmins,
  SAMPLE_PIN,
  seedMembers,
  type SampleContext,
} from './sample/accounts';
import { seedHistory } from './sample/history';
import {
  seedLivePartnerFlows,
  seedSettlements,
  setupPartners,
} from './sample/partner-flows';
import { removeSampleFiles, resetSampleDatabase } from './sample/reset';
import { writeSampleShopEnv } from './sample/sample-shop-env';
import { seedLiveUserFlows } from './sample/user-flows';

const TAG = '[seed:sample]';
// 「공통12!@」를 영문 자판으로 친 값
const DEFAULT_PASSWORD = 'rhdxhd12!@';

/**
 * 로컬 개발 DB를 비우고 모든 화면을 볼 수 있는 샘플 데이터를 다시 넣는다.
 * - 오늘 진행 중인 흐름: 실제 서비스 호출 (잔액·원장·알림·감사 로그까지 맞음)
 * - 과거 이력(2026-01-01~): 이력 전용 회원으로 시각을 지정해 SQL로 넣음 — 대시보드 비교용
 */
function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} 환경변수가 필요해요.`);
  }
  return value;
}

function isPortOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

async function seedSampleData(): Promise<void> {
  if ((process.env.NODE_ENV ?? 'development') === 'production') {
    throw new Error('운영 환경에서는 샘플 데이터를 넣지 않아요.');
  }
  if (process.env.DATABASE_NAME !== 'brit') {
    throw new Error(
      `로컬 개발 DB(brit)에서만 실행해요. 지금 DATABASE_NAME=${process.env.DATABASE_NAME}`,
    );
  }
  const sysadminPassword = requireEnv('SEED_SYS_ADMIN_PASSWORD');
  const pinPepper = requireEnv('TRANSACTION_PIN_PEPPER');
  const encryptionKey = requireEnv('ACCOUNT_ENCRYPTION_KEY');
  const identityPepper = requireEnv('IDENTITY_PEPPER');
  const password = process.env.SEED_SAMPLE_PASSWORD?.trim() || DEFAULT_PASSWORD;

  // 떠 있는 서버의 워커가 시드와 겹치면 상태가 꼬인다
  const apiPort = Number(process.env.PORT ?? 3000);
  if (await isPortOpen(apiPort)) {
    throw new Error(
      `API 서버가 ${apiPort}번 포트에서 떠 있어요. 서버를 끄고 다시 실행해 주세요.`,
    );
  }

  // 시드는 쿼리가 수천 개라 SQL 로그를 끄고 오류만 남긴다
  dataSource.setOptions({ logging: ['error'] });
  await dataSource.initialize();
  // 앱의 migrationsRun은 빌드 결과(*.js)만 보므로 ts-node에서는 여기서 직접 적용한다
  await dataSource.runMigrations({ transaction: 'each' });
  await resetSampleDatabase(dataSource);
  await removeSampleFiles();
  console.log(`${TAG} DB를 비웠어요 (migrations·banks·matching_policies 유지)`);

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  app.get(DataSource).setOptions({ logging: ['error'] });
  // 워커가 시드 도중 상태를 바꾸지 않게 스케줄을 모두 멈춘다
  const scheduler = app.get(SchedulerRegistry);
  scheduler.getIntervals().forEach((name) => scheduler.deleteInterval(name));
  scheduler.getTimeouts().forEach((name) => scheduler.deleteTimeout(name));
  scheduler.getCronJobs().forEach((_, name) => scheduler.deleteCronJob(name));

  try {
    const ctx: SampleContext = {
      now: new Date(),
      password,
      ...(await createAdmins(dataSource, {
        sysadminPassword,
        password,
        pinPepper,
      })),
      users: {},
      partners: {} as SampleContext['partners'],
      sampleShopSecrets: null,
    };

    await seedMembers(app, dataSource, ctx);
    console.log(`${TAG} 회원 가입·심사·계좌 변경·Coin 지급`);
    await setupPartners(app, dataSource, ctx);
    console.log(`${TAG} 업체 2곳·연동 키·수수료·정산 정책`);

    const history = await seedHistory({
      dataSource,
      ctx,
      passwordHash: await hashSecret(password),
      pinHash: await hashTransactionPin(SAMPLE_PIN, pinPepper),
      encryptionKey,
      identityPepper,
    });
    console.log(
      `${TAG} 과거 이력: 회원 ${history.users} · 거래 ${history.trades} · 분쟁 ${history.disputes} · 업체 거래 ${history.partnerExchanges}`,
    );

    await seedSettlements(app, dataSource, ctx);
    console.log(`${TAG} 정산서·입금·배분·반환`);
    await seedLiveUserFlows(app, dataSource, ctx);
    console.log(`${TAG} 오늘의 거래 T1~T8·분쟁·고객센터`);
    await seedLivePartnerFlows(app, dataSource, ctx);
    console.log(`${TAG} 오늘의 충전·환전·업체 결과 확인·도메인 이전`);

    if (ctx.sampleShopSecrets) {
      console.log(`${TAG} ${await writeSampleShopEnv(ctx.sampleShopSecrets)}`);
    }
    printAccounts(ctx, password);
  } finally {
    await app.close();
    await dataSource.destroy();
  }
}

function printAccounts(ctx: SampleContext, password: string): void {
  const rows: Array<[string, string]> = [
    ['sysadmin', 'SYS_ADMIN · 비밀번호는 SEED_SYS_ADMIN_PASSWORD'],
    ['admin01 / admin02', '관리자 · 분쟁 T7·고객센터 담당'],
    ['user01~03', '판매자 · 샘플샵 연결(충전·환전)'],
    ['user04', '샘플샵 연결 · 환전 「업체 결과 확인 필요」'],
    ['user05~06', '데모몰 연결 · 계좌 변경 대기(05)·승인(06)'],
    ['user07', '계좌 변경 반려 · T1 구매자(입금 대기)'],
    ['user08~16', 'T1~T8 판매자·구매자'],
    ['user17·18', '마켓 거래 요청 대기'],
    ['user19·20', '거절된 거래 요청'],
    ['owner01 / manager01', '샘플샵 업체 포털 (OWNER / MANAGER)'],
    ['owner02', '데모몰 업체 포털 (OWNER)'],
    ['pend01·02 / rej01', '가입 심사 대기 / 반려'],
    ['hist001~', '과거 이력 회원'],
  ];
  console.log('');
  console.log(`${TAG} 완료 — 공통 비밀번호 ${password} · PIN ${SAMPLE_PIN}`);
  for (const [account, role] of rows) {
    console.log(`  ${account.padEnd(22)} ${role}`);
  }
  for (const [code, partner] of Object.entries(ctx.partners)) {
    console.log(`  업체 ${code.padEnd(17)} clientId ${partner.publicClientId}`);
  }
}

seedSampleData().catch((error: unknown) => {
  console.error(`${TAG} 실패:`, error);
  process.exitCode = 1;
});
