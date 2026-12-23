/** @type {Partial<import("typedoc").TypeDocOptions>} */
const config = {
    entryPoints: ["./src/SvgSanitizer.ts"],
    out: "doc",
    tsconfig: "./tsconfig.build.json",
    externalPattern: [
        "**/node_modules/**", "**/packages/!(h5p-svg-sanitizer)/**"
    ],
};

export default config;
