import { join } from 'path';

import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

import { TYPEORM_ENTITIES } from './typeorm-entities';

/** TypeORM에 등록하는 엔티티 목록 (호환 export) */
export const entities = TYPEORM_ENTITIES;

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        type: 'postgres' as const,
        host: configService.getOrThrow<string>('DATABASE_HOST'),
        port: Number(configService.getOrThrow<string>('DATABASE_PORT')),
        username: configService.getOrThrow<string>('DATABASE_USERNAME'),
        password: configService.getOrThrow<string>('DATABASE_PASSWORD'),
        database: configService.getOrThrow<string>('DATABASE_NAME'),
        entities: TYPEORM_ENTITIES,
        // 스키마는 마이그레이션만으로 바꾼다. synchronize는 엔티티에 없는 제약·인덱스를 지우고
        // 정의가 다른 컬럼을 DROP→ADD 하므로 어떤 환경에서도 켜지 않는다.
        synchronize: false,
        // 기동할 때 밀린 마이그레이션을 적용한다(빌드 결과 `dist/database/migrations/*.js`)
        migrations: [join(__dirname, 'migrations', '*.js')],
        migrationsRun: true,
        logging: configService.get<string>('NODE_ENV') !== 'production',
      }),
    }),
  ],
  exports: [TypeOrmModule],
})
export class DatabaseModule {}
