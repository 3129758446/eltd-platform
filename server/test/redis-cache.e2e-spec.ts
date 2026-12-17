import { formatLocalDate } from '../src/database/date.util';
import { DashboardCacheService } from '../src/cache/dashboard-cache.service';
import { DashboardService } from '../src/dashboard/dashboard.service';
import { PermissionService } from '../src/permissions/permission.service';

function memoryCache() {
  const values = new Map<string, string>();
  return {
    enabled: true,
    get: jest.fn(async (key: string) => values.get(key) ?? null),
    set: jest.fn(async (key: string, value: string) => {
      values.set(key, value);
      return true;
    }),
    setVersion: jest.fn(async (key: string, value: string, onlyIfMissing = false) => {
      if (onlyIfMissing && values.has(key)) return false;
      values.set(key, value);
      return true;
    }),
  };
}

describe('Redis-backed service behavior', () => {
  it('uses a cached dashboard for the current date without querying the database', async () => {
    const data = { stats: { totalCourses: 2 }, charts: { activity: [] } };
    const cache = { currentKey: jest.fn(async () => 'current'), read: jest.fn(async () => data) };
    const courses = { count: jest.fn() };
    const dashboard = new DashboardService(courses as never, {} as never, {} as never, {} as never, cache as never);

    await expect(dashboard.getDashboard()).resolves.toBe(data);
    expect(cache.currentKey).toHaveBeenCalledWith(formatLocalDate(new Date()));
    expect(courses.count).not.toHaveBeenCalled();
  });

  it('writes dashboard results with a five-minute TTL less the query time', async () => {
    const clock = jest.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(2500);
    try {
      const cache = { currentKey: async () => 'current', read: async () => null, write: jest.fn() };
      const query = {
        select: jest.fn().mockReturnThis(), addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(), orderBy: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(), getRawMany: async () => [],
      };
      const repository = { count: async () => 0, countBy: async () => 0, createQueryBuilder: () => query };
      const activity = { listRecentActivity: async () => [] };
      const dashboard = new DashboardService(repository as never, repository as never, repository as never, activity as never, cache as never);

      const result = await dashboard.getDashboard();

      expect(cache.write).toHaveBeenCalledWith('current', result, 298);
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps an in-flight dashboard result on the version it read before invalidation', async () => {
    const cache = memoryCache();
    const dashboardCache = new DashboardCacheService(cache as never);
    const oldKey = (await dashboardCache.currentKey('2026-11-26'))!;
    await dashboardCache.invalidate();
    const newKey = (await dashboardCache.currentKey('2026-11-26'))!;

    const stale = {
      stats: { totalCourses: 1, publishedCourses: 1, totalStudents: 0, activeStudents: 0 },
      charts: { enrollment: [], activity: [], statusDist: [], categoryDist: [] },
    };
    await dashboardCache.write(oldKey, stale, 30);

    expect(newKey).not.toEqual(oldKey);
    await expect(dashboardCache.read(oldKey)).resolves.toEqual(stale);
    await expect(dashboardCache.read(newKey)).resolves.toBeNull();
  });

  it('uses MySQL role versions to avoid serving cached permissions after revocation', async () => {
    const cache = memoryCache();
    const roles = { findOne: jest.fn().mockResolvedValue({ permission_revision: 'old' }) };
    const mappings = { find: jest.fn().mockResolvedValue([{ permission_code: 'dashboard:view' }]) };
    const permissions = new PermissionService(roles as never, mappings as never, {} as never, {} as never, cache as never);

    await expect(permissions.getPermissionsByRole('teacher')).resolves.toEqual(['dashboard:view']);
    await expect(permissions.getPermissionsByRole('teacher')).resolves.toEqual(['dashboard:view']);
    expect(mappings.find).toHaveBeenCalledTimes(1);

    roles.findOne.mockResolvedValue({ permission_revision: 'new' });
    mappings.find.mockResolvedValue([]);
    await expect(permissions.getPermissionsByRole('teacher')).resolves.toEqual([]);
    await expect(permissions.getPermissionsByRole('teacher')).resolves.toEqual([]);
    expect(mappings.find).toHaveBeenCalledTimes(2);
  });

  it('does not cache a permission lookup when its role revision changes in flight', async () => {
    const cache = memoryCache();
    const roles = { findOne: jest.fn()
      .mockResolvedValueOnce({ permission_revision: 'old' })
      .mockResolvedValueOnce({ permission_revision: 'new' }) };
    const mappings = { find: jest.fn().mockResolvedValue([{ permission_code: 'dashboard:view' }]) };
    const permissions = new PermissionService(roles as never, mappings as never, {} as never, {} as never, cache as never);

    await permissions.getPermissionsByRole('teacher');

    expect(cache.set).not.toHaveBeenCalled();
  });
});
