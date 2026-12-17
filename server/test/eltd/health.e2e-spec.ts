import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createEltdDataSource } from '../../src/eltd/database/config';
import { EltdDatabaseService } from '../../src/eltd/database/eltd-database.service';
import { EltdModule } from '../../src/eltd/eltd.module';
import { ELTD_AUTH_CONFIG } from '../../src/eltd/auth/auth.config';

const config = {
  ELTD_MYSQL_HOST: '127.0.0.1',
  ELTD_MYSQL_USER: 'eltd',
  ELTD_MYSQL_DATABASE: 'eltd_platform_db_test',
};

describe('ELTD M1.0 database isolation and probes', () => {
  let app: INestApplication;
  let source: DataSource;
  const probe = jest.fn();

  beforeEach(async () => {
    probe.mockReset();
    source = { isInitialized: true, migrations: [], query: probe, destroy: jest.fn() } as unknown as DataSource;
    const module = await Test.createTestingModule({ imports: [EltdModule] })
      .overrideProvider(DataSource)
      .useValue(source)
      .overrideProvider(ELTD_AUTH_CONFIG)
      .useValue({ secret: 'test-secret-for-eltd-probe-00000000', webOrigin: 'http://127.0.0.1:5174', secureCookies: false })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('rejects EduFlow and keeps ELTD migrations explicit', () => {
    expect(() => createEltdDataSource({ ...config, ELTD_MYSQL_DATABASE: 'eduflow_course_admin' }))
      .toThrow('ELTD_MYSQL_DATABASE');
    expect(() => createEltdDataSource({ ...config, ELTD_MYSQL_PORT: '0' })).toThrow('ELTD_MYSQL_PORT');
    expect(createEltdDataSource(config).options).toMatchObject({
      database: 'eltd_platform_db_test',
      migrationsTableName: 'eltd_migrations',
      migrationsRun: false,
      synchronize: false,
    });
  });

  it('responds to liveness even when the database is unavailable', async () => {
    probe.mockRejectedValue(new Error('Connection refused'));
    await request(app.getHttpServer()).get('/health/live').expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ code: 0, data: { status: 'UP' } }));
    expect(probe).not.toHaveBeenCalled();
    await request(app.getHttpServer()).get('/health/ready').expect(503)
      .expect(({ body }) => {
        expect(body.data.reason).toBe('DEPENDENCY_UNAVAILABLE');
        expect(JSON.stringify(body)).not.toContain('Connection refused');
      });
  });

  it('becomes ready after the registered migrations are applied', async () => {
    source.migrations.push({ name: 'ExampleMigration' } as DataSource['migrations'][number]);
    probe.mockResolvedValueOnce([{ '1': 1 }]).mockResolvedValueOnce([]);
    await request(app.getHttpServer()).get('/health/ready').expect(503);
    probe.mockResolvedValueOnce([{ '1': 1 }]).mockResolvedValueOnce([{ name: 'ExampleMigration' }]);
    await request(app.getHttpServer()).get('/health/ready').expect(200);
    expect(probe.mock.calls.every(([sql]) => sql.startsWith('SELECT'))).toBe(true);
  });

  it('shares a database connection attempt between concurrent probes', async () => {
    const connection = { isInitialized: false, migrations: [], query: probe };
    const pending = connection as unknown as DataSource;
    let finish!: (source: DataSource) => void;
    pending.initialize = jest.fn().mockImplementation(() => {
      connection.isInitialized = true;
      return new Promise<DataSource>((resolve) => { finish = resolve; });
    });
    probe.mockResolvedValue([{ '1': 1 }]);
    const readiness = new EltdDatabaseService(pending);
    const first = readiness.isReady();
    const second = readiness.isReady();
    await Promise.resolve();
    expect(probe).not.toHaveBeenCalled();
    finish(pending);
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(pending.initialize).toHaveBeenCalledTimes(1);
  });
});
