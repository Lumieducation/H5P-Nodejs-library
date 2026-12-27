import type { S3 } from '@aws-sdk/client-s3';
import type { Collection } from 'mongodb';

import MongoS3ContentStorage from '../src/MongoS3ContentStorage';
import MongoS3LibraryStorage from '../src/MongoS3LibraryStorage';
import User from './User';

const library = {
    machineName: 'H5P.Example',
    majorVersion: 1,
    minorVersion: 0
};

function setup() {
    // Bound the mock even if the implementation follows a cycle.
    const listObjectsV2 = vi.fn().mockRejectedValue(new Error('extra page'));
    const s3 = { listObjectsV2 } as unknown as S3;
    const collection = {} as Collection<any>;
    const options = { s3Bucket: 'test' };
    const contents = new MongoS3ContentStorage(s3, collection, options);
    const libraries = new MongoS3LibraryStorage(s3, collection, options);
    return {
        listObjectsV2,
        content: () => contents.listFiles('example', new User()),
        library: () => libraries.listFiles(library),
        languages: () => libraries.getLanguages(library)
    };
}

describe.each([
    ['content', 'example/', ['en.json', 'other.js']],
    ['library', 'H5P.Example-1.0/', ['en.json', 'other.js', 'library.json']],
    ['languages', 'H5P.Example-1.0/language/', ['en']]
] as const)('%s pagination', (method, prefix, expected) => {
    const first = {
        Contents: [{ Key: prefix + 'en.json' }],
        IsTruncated: true,
        NextContinuationToken: 'a'
    };

    it.each([
        ['missing token', ['a', undefined]],
        ['immediate repeat', ['a', 'a']],
        ['cycle', ['a', 'b', 'a']]
    ] as const)('discards incomplete results on a %s', async (_, tokens) => {
        const storage = setup();
        for (const token of tokens) {
            storage.listObjectsV2.mockResolvedValueOnce({
                ...first,
                NextContinuationToken: token
            });
        }
        if (method === 'content') {
            await expect(storage.content()).rejects.toThrow(
                'Invalid S3 continuation.'
            );
        } else {
            await expect(storage[method]()).resolves.toEqual([]);
        }
        expect(storage.listObjectsV2).toHaveBeenCalledTimes(tokens.length);
    });

    it('preserves the fallback for a failed page request', async () => {
        const storage = setup();
        storage.listObjectsV2.mockResolvedValueOnce(first);
        await expect(storage[method]()).resolves.toEqual([]);
        expect(storage.listObjectsV2).toHaveBeenCalledTimes(2);
    });

    it('follows distinct tokens and starts each listing afresh', async () => {
        const storage = setup();
        for (let i = 0; i < 2; i += 1) {
            storage.listObjectsV2
                .mockResolvedValueOnce(first)
                .mockResolvedValueOnce({
                    Contents: [],
                    IsTruncated: true,
                    NextContinuationToken: 'b'
                })
                .mockResolvedValueOnce({
                    Contents: [{ Key: prefix + 'other.js' }]
                });
            // eslint-disable-next-line no-await-in-loop
            await expect(storage[method]()).resolves.toEqual(expected);
        }
        expect(
            storage.listObjectsV2.mock.calls.map(
                ([input]) => input.ContinuationToken
            )
        ).toEqual([undefined, 'a', 'b', undefined, 'a', 'b']);
    });
});

it('rejects malformed content pagination even when Contents is absent', async () => {
    const storage = setup();
    storage.listObjectsV2.mockResolvedValueOnce({ IsTruncated: true });
    await expect(storage.content()).rejects.toThrow('Invalid S3 continuation.');
    expect(storage.listObjectsV2).toHaveBeenCalledTimes(1);
});
