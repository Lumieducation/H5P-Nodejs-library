/** @type {Partial<import("typedoc").TypeDocOptions>} */
const config = {
    entryPoints: ["./src/index.ts"],
    out: "doc",
    tsconfig: "./tsconfig.build.json",
    externalPattern: [
        "**/node_modules/**", "**/packages/!(h5p-express)/**"
    ],
};

export default config;
