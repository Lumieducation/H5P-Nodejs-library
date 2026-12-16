import { readFile } from 'fs/promises';
import path from 'path';

import SimpleTranslator from '../src/helpers/SimpleTranslator';

describe('Mongo library storage errors', () => {
    it.each(['en', 'de'])(
        'provides %s messages without exposing file or database details',
        async (language) => {
            // MongoS3LibraryStorage uses both namespaces. Its metadata
            // checks can fail before the first file is uploaded.
            for (const [namespace, keys] of [
                [
                    'mongo-library-storage',
                    [
                        'install-library-already-installed',
                        'error-adding-metadata'
                    ]
                ],
                [
                    'mongo-s3-library-storage',
                    ['s3-upload-error', 'library-not-found', 'update-error']
                ]
            ] as const) {
                const messages = JSON.parse(
                    await readFile(
                        path.join(
                            __dirname,
                            '../assets/translations',
                            namespace,
                            `${language}.json`
                        ),
                        'utf8'
                    )
                );
                const translator = new SimpleTranslator({
                    [namespace]: messages
                });
                for (const key of keys) {
                    const id = `${namespace}:${key}`;
                    const message = translator.t(id);
                    expect(message).not.toBe(id);
                    expect(message.trim()).not.toBe('');
                    expect(message).not.toContain('{{');
                }
            }
        }
    );
});
