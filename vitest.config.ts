import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        alias: {
            // Tests of h5p-react use the source instead of the last build.
            '@lumieducation/h5p-webcomponents': path.resolve(
                __dirname,
                'packages/h5p-webcomponents/src/index.ts'
            )
        }
    },
    test: {
        globals: true,
        environment: 'node',
        testTimeout: Number(process.env.TEST_TIMEOUT) || 45000,
        hookTimeout: Number(process.env.TEST_TIMEOUT) || 45000,
        clearMocks: true,
        include: [
            'packages/h5p-redis-lock/test/RedisLockProvider.errors.test.ts',
            'packages/h5p-server/test/**/*.test.ts',
            'packages/h5p-examples/test/**/*.test.ts',
            'packages/h5p-express/test/**/*.test.ts',
            'packages/h5p-react/test/**/*.test.tsx',
            'packages/h5p-svg-sanitizer/test/**/*.test.ts',
            'packages/h5p-webcomponents/test/**/*.test.ts'
        ],
        exclude: [
            '**/node_modules/**',
            '**/h5p-mongos3/**',
            '**/h5p-html-exporter/**',
            '**/integration/**'
        ],
        coverage: {
            provider: 'v8',
            reporter: ['lcov', 'text'],
            reportsDirectory: './coverage'
        }
    }
});
