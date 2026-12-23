/** @type {Partial<import("typedoc").TypeDocOptions>} */
const config = {
    entryPoints: ["./src/index.ts"],
    out: "doc",
    tsconfig: "./tsconfig.es2015.json",
    compilerOptions: {
        resolveJsonModule: true,
    },
    externalPattern: [
        "**/node_modules/**", "**/packages/!(h5p-react)/**"
    ],    
};

export default config;
