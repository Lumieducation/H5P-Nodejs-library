/** @type {Partial<import("typedoc").TypeDocOptions>} */
const config = {
    entryPoints: ["./src/RedisLockProvider.ts"],
    out: "doc",
    tsconfig: "./tsconfig.build.json",
    externalPattern: [
        "**/node_modules/**", "**/packages/!(h5p-redis-lock)/**"
    ],
};

export default config;
