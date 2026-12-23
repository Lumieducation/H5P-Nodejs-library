/** @type {Partial<import("typedoc").TypeDocOptions>} */
const config = {
    entryPoints: ["./src/index.ts"],
    out: "doc",
    tsconfig: "./tsconfig.es2015.json",
    externalPattern: [
        "**/node_modules/**", "**/packages/!(h5p-webcomponents)/**"
    ],
};

export default config;
