/**
 * @jest-environment node
 */

// Un solo cliente de Redis por proceso, también con NODE_ENV=production.

const mockRedisConstructor = jest.fn();

jest.mock("server-only", () => ({}));
jest.mock("ioredis", () => ({ __esModule: true, default: mockRedisConstructor }));

type RedisModule = typeof import("@/lib/redis");

const env = process.env as Record<string, string | undefined>;
const globalForRedis = globalThis as unknown as { redis?: unknown };

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete env[name];
  else env[name] = value;
}

function loadRedisModule(): RedisModule {
  return require("@/lib/redis") as RedisModule;
}

describe("cliente de Redis en producción", () => {
  const originalNodeEnv = env.NODE_ENV;
  const originalRedisUrl = env.REDIS_URL;
  const hadGlobalRedis = "redis" in globalForRedis;
  const originalGlobalRedis = globalForRedis.redis;

  beforeEach(() => {
    env.NODE_ENV = "production";
    env.REDIS_URL = "redis://redis.invalid:6379";
    delete globalForRedis.redis;
    jest.resetModules();
    mockRedisConstructor.mockReset();
    mockRedisConstructor.mockImplementation(() => ({
      incr: jest.fn().mockResolvedValue(1),
      expire: jest.fn().mockResolvedValue(1),
      ttl: jest.fn().mockResolvedValue(60),
    }));
  });

  afterAll(() => {
    restoreEnv("NODE_ENV", originalNodeEnv);
    restoreEnv("REDIS_URL", originalRedisUrl);
    if (hadGlobalRedis) globalForRedis.redis = originalGlobalRedis;
    else delete globalForRedis.redis;
  });

  it("construye Redis una sola vez para varias órdenes", async () => {
    const { redis } = loadRedisModule();

    await redis.incr("k");
    await redis.expire("k", 60);
    await redis.ttl("k");
    await redis.incr("k");

    expect(mockRedisConstructor).toHaveBeenCalledTimes(1);
    expect(mockRedisConstructor).toHaveBeenCalledWith("redis://redis.invalid:6379", {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      lazyConnect: true,
      retryStrategy: expect.any(Function),
    });
  });

  it("limita a 500 ms la espera entre reconexiones", async () => {
    const { redis } = loadRedisModule();
    await redis.incr("k");

    const { retryStrategy } = mockRedisConstructor.mock.calls[0][1];

    expect(retryStrategy(1)).toBe(50);
    expect(retryStrategy(10)).toBe(500);
    expect(retryStrategy(1000)).toBe(500);
  });

  it("reutiliza el cliente al recargar el módulo sin borrar globalThis", async () => {
    const first = loadRedisModule();
    await first.redis.incr("k");

    jest.resetModules();
    const second = loadRedisModule();
    await second.redis.incr("k");

    expect(second).not.toBe(first);
    expect(mockRedisConstructor).toHaveBeenCalledTimes(1);
  });
});
