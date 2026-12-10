import {
  findDeploymentEnvProblems,
  validateDeploymentEnv,
} from './deployment-env.util';

describe('deployment-env.util (운영 도메인 환경변수 검사)', () => {
  const validProduction = {
    NODE_ENV: 'production',
    CORS_ORIGINS:
      'https://app.brit.example,https://admin.brit.example,https://partner.brit.example',
    BRIT_EMBED_BASE_URL: 'https://app.brit.example',
  };

  it('개발 환경은 값이 없어도 통과한다 (localhost 기본값 사용)', () => {
    expect(findDeploymentEnvProblems({ NODE_ENV: 'development' })).toEqual([]);
    expect(findDeploymentEnvProblems({})).toEqual([]);
  });

  it('운영 환경에서 값이 모두 올바르면 통과한다', () => {
    expect(validateDeploymentEnv(validProduction)).toBe(validProduction);
  });

  it('운영 환경에서 BRIT_EMBED_BASE_URL·CORS_ORIGINS가 없으면 부팅을 멈춘다', () => {
    expect(() => validateDeploymentEnv({ NODE_ENV: 'production' })).toThrow(
      /CORS_ORIGINS가 비어 있어요[\s\S]*BRIT_EMBED_BASE_URL이 없어요/,
    );
  });

  it('Embed 도메인이 CORS_ORIGINS에 없으면 알려 준다 (Brit 도메인 변경 누락)', () => {
    const problems = findDeploymentEnvProblems({
      ...validProduction,
      BRIT_EMBED_BASE_URL: 'https://new-app.brit.example',
    });
    expect(problems).toEqual([
      expect.stringContaining(
        '"https://new-app.brit.example"이 CORS_ORIGINS에 없어요',
      ),
    ]);
  });

  it('localhost·http Embed 주소와 경로가 붙은 CORS origin을 거절한다', () => {
    const problems = findDeploymentEnvProblems({
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://app.brit.example/,http://localhost:5173',
      BRIT_EMBED_BASE_URL: 'http://localhost:5173',
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining('끝 슬래시'),
        expect.stringContaining('로컬 주소 "http://localhost:5173"'),
        expect.stringContaining('https 주소여야 해요'),
      ]),
    );
  });
});
