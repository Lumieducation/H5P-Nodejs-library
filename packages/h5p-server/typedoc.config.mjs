/** @type {Partial<import("typedoc").TypeDocOptions>} */
const config = {
    entryPoints: ["./src/index.ts"],
    out: "doc",
    tsconfig: "./tsconfig.build.json",
    compilerOptions: {
        resolveJsonModule: true,
    },
    externalPattern: [
        "**/node_modules/**", "**/packages/!(h5p-server)/**"
    ],
};

export default config;
