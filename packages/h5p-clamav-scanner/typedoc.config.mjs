/** @type {Partial<import("typedoc").TypeDocOptions>} */
const config = {
    entryPoints: ["./src/ClamAVScanner.ts"],
    out: "doc",
    tsconfig: "./tsconfig.build.json",
    externalPattern: [
        "**/node_modules/**", "**/packages/!(h5p-clamav-scanner)/**"
    ],
};

export default config;
