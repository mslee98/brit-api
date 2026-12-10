/**
 * 운영(`NODE_ENV=production`) 부팅 시 도메인 관련 환경변수를 검사한다.
 *
 * 값이 빠지면 코드의 개발용 기본값(localhost)이 조용히 쓰여서
 * 업체에 localhost `payUrl`·`linkUrl`이 내려가거나 Embed 팝업의 API 호출이 CORS로 막힌다.
 * 그래서 운영에서는 기본값을 쓰지 않고, 문제가 있으면 서버가 뜨지 않게 한다.
 */
const LOCAL_HOSTNAMES = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '[::1]',
]);

function isLocalHostname(hostname: string): boolean {
  return LOCAL_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost');
}

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** 문제 목록을 돌려준다. 비어 있으면 통과. */
export function findDeploymentEnvProblems(
  config: Record<string, unknown>,
): string[] {
  if (config.NODE_ENV !== 'production') {
    return [];
  }

  const problems: string[] = [];
  const corsRaw =
    typeof config.CORS_ORIGINS === 'string' ? config.CORS_ORIGINS.trim() : '';
  const embedRaw =
    typeof config.BRIT_EMBED_BASE_URL === 'string'
      ? config.BRIT_EMBED_BASE_URL.trim()
      : '';

  const corsOrigins = corsRaw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (corsOrigins.length === 0) {
    problems.push(
      'CORS_ORIGINS가 비어 있어요. brit-front·brit-admin·brit-partner 운영 origin을 쉼표로 넣어 주세요.',
    );
  }
  for (const origin of corsOrigins) {
    const url = parseUrl(origin);
    if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
      problems.push(`CORS_ORIGINS의 "${origin}"는 올바른 origin이 아니에요.`);
      continue;
    }
    if (url.origin !== origin) {
      problems.push(
        `CORS_ORIGINS의 "${origin}"에 경로나 끝 슬래시가 있어요. "${url.origin}"처럼 origin만 넣어 주세요.`,
      );
    }
    if (isLocalHostname(url.hostname)) {
      problems.push(
        `CORS_ORIGINS에 운영에서 쓸 수 없는 로컬 주소 "${origin}"가 있어요.`,
      );
    }
  }

  if (!embedRaw) {
    problems.push(
      'BRIT_EMBED_BASE_URL이 없어요. 업체 팝업(payUrl·linkUrl)이 열릴 brit-front 운영 주소를 넣어 주세요.',
    );
  } else {
    const embedUrl = parseUrl(embedRaw);
    if (!embedUrl || embedUrl.protocol !== 'https:') {
      problems.push(`BRIT_EMBED_BASE_URL "${embedRaw}"는 https 주소여야 해요.`);
    } else {
      if (isLocalHostname(embedUrl.hostname)) {
        problems.push(
          `BRIT_EMBED_BASE_URL "${embedRaw}"는 로컬 주소라 운영에서 쓸 수 없어요.`,
        );
      }
      if (corsOrigins.length > 0 && !corsOrigins.includes(embedUrl.origin)) {
        problems.push(
          `BRIT_EMBED_BASE_URL의 origin "${embedUrl.origin}"이 CORS_ORIGINS에 없어요. 이대로면 Embed 팝업의 API 호출이 CORS로 막혀요.`,
        );
      }
    }
  }

  return problems;
}

/** `ConfigModule.forRoot({ validate })`용. 운영에서 문제가 있으면 부팅을 멈춘다. */
export function validateDeploymentEnv(
  config: Record<string, unknown>,
): Record<string, unknown> {
  const problems = findDeploymentEnvProblems(config);
  if (problems.length > 0) {
    throw new Error(
      `운영 환경변수 설정을 확인해 주세요.\n- ${problems.join('\n- ')}`,
    );
  }
  return config;
}
