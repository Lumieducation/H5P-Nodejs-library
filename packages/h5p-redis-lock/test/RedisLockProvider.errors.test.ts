import { lock } from 'simple-redis-mutex';
import { RedisClientType } from 'redis';

import RedisLockProvider from '../src/RedisLockProvider';

// Uses the real library, but allows single tests to replace lock().
vi.mock('simple-redis-mutex', async (importOriginal) => ({
    lock: vi.fn((await importOriginal<{ lock: typeof lock }>()).lock)
}));

/**
 * Creates a minimal in-memory replacement for the Redis client, so that no
 * running Redis instance is needed.
 */
function createFakeRedis(): RedisClientType {
    const store = new Map<string, string>();
    const release = async (
        _script: string,
        { keys }: { keys: string[] }
    ): Promise<void> => {
        store.delete(keys[0]);
    };
    return {
        duplicate: () => ({
            isOpen: true,
            on: () => {},
            connect: async () => {},
            subscribe: async () => {}
        }),
        evalSha: release,
        incr: async () => 1,
        on: () => {},
        scriptLoad: async () => 'sha',
        set: async (key: string, value: string) => {
            if (store.has(key)) {
                return null;
            }
            store.set(key, value);
            return 'OK';
        }
    } as unknown as RedisClientType;
}

describe('errors when acquiring locks with RedisLockProvider', () => {
    it("rejects with 'timeout' and doesn't call the callback if the lock is held for too long", async () => {
        const provider = new RedisLockProvider(createFakeRedis());
        const options = { maxOccupationTime: 10000, timeout: 50 };
        const callback = vi.fn(async () => 'second');

        let finishFirst: (value: string) => void;
        let first: Promise<string>;
        await new Promise<void>((firstHasLock) => {
            first = provider.acquire(
                'key',
                () => {
                    firstHasLock();
                    return new Promise<string>((resolve) => {
                        finishFirst = resolve;
                    });
                },
                options
            );
        });

        await expect(
            provider.acquire('key', callback, options)
        ).rejects.toThrow(/^timeout$/);
        expect(callback).not.toHaveBeenCalled();

        // The holder isn't affected and the lock can be acquired afterwards.
        finishFirst('first');
        await expect(first).resolves.toBe('first');
        await expect(provider.acquire('key', callback, options)).resolves.toBe(
            'second'
        );
    });

    it.each([
        ['an Error', new Error('Socket closed unexpectedly')],
        ['a string', 'Socket closed unexpectedly'],
        ['undefined', undefined]
    ])(
        "rejects with the same value and doesn't call the callback if lock() rejects with %s",
        async (_name, reason) => {
            vi.mocked(lock).mockRejectedValueOnce(reason);
            const callback = vi.fn(async () => 'result');

            const [result] = await Promise.allSettled([
                new RedisLockProvider(createFakeRedis()).acquire(
                    'key',
                    callback,
                    { maxOccupationTime: 10000, timeout: 50 }
                )
            ]);

            expect(result.status).toBe('rejected');
            expect((result as PromiseRejectedResult).reason).toBe(reason);
            expect(callback).not.toHaveBeenCalled();
        }
    );
});
