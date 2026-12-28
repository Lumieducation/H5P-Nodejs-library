import type { S3 } from '@aws-sdk/client-s3';
import { Binary, type Collection } from 'mongodb';
import { Readable, Writable } from 'stream';
import { buffer } from 'stream/consumers';
import { pipeline } from 'stream/promises';

import MongoLibraryStorage from '../src/MongoLibraryStorage';
import MongoS3LibraryStorage from '../src/MongoS3LibraryStorage';

const library = {
    machineName: 'H5P.Example',
    majorVersion: 1,
    minorVersion: 0
};

function mongoWithFile(data: Binary | Buffer) {
    const findOne = vi.fn().mockResolvedValue({ files: [{ data }] });
    return new MongoLibraryStorage({ findOne } as unknown as Collection<any>);
}

describe('library file streams', () => {
    it('reads only the written bytes of a BSON binary', async () => {
        const data = new Binary();
        data.put(255);
        data.put(0);
        const stream = await mongoWithFile(data).getFileStream(
            library,
            'file.bin'
        );

        expect(await buffer(stream)).toEqual(Buffer.from([255, 0]));
    });

    it('respects the bounds of a promoted Buffer', async () => {
        const data = Buffer.from([1, 2, 3]).subarray(1, 2);
        const stream = await mongoWithFile(data).getFileStream(
            library,
            'file.bin'
        );

        expect(await buffer(stream)).toEqual(Buffer.from([2]));
    });

    it('finishes an empty file without yielding data', async () => {
        const stream = await mongoWithFile(
            new Binary(Buffer.alloc(0))
        ).getFileStream(library, 'empty.bin');

        expect(await buffer(stream)).toHaveLength(0);
    });

    it('feeds a slow writer in bounded byte chunks', async () => {
        const data = Buffer.alloc(512 * 1024, 0xab);
        const stream = await mongoWithFile(new Binary(data)).getFileStream(
            library,
            'large.bin'
        );
        const received: Buffer[] = [];
        const sink = new Writable({
            highWaterMark: 1,
            write(chunk, _encoding, done) {
                received.push(chunk);
                setImmediate(done);
            }
        });

        await pipeline(stream, sink);
        expect(stream.readableObjectMode).toBe(false);
        expect(received.length).toBeGreaterThan(1);
        expect(Buffer.concat(received).equals(data)).toBe(true);
    });

    it('streams UTF-8 library metadata from either adapter without reading S3', async () => {
        const metadata = { ...library, title: 'Lernen 🌍 日本語' };
        const findOne = vi
            .fn()
            .mockResolvedValueOnce(null)
            .mockResolvedValue({ metadata });
        const mongo = { findOne } as unknown as Collection<any>;
        const getObject = vi.fn();
        const plain = new MongoLibraryStorage(mongo);
        const hybrid = new MongoS3LibraryStorage(
            { getObject } as unknown as S3,
            mongo,
            { s3Bucket: 'test' }
        );

        const streams = await Promise.all([
            plain.getFileStream(library, 'library.json'),
            hybrid.getFileStream(library, 'library.json')
        ]);
        const expected = Buffer.from(JSON.stringify(metadata));
        expect(await Promise.all(streams.map((s) => buffer(s)))).toEqual([
            expected,
            expected
        ]);
        expect(getObject).not.toHaveBeenCalled();
    });

    it('keeps S3 object bodies streaming directly', async () => {
        const body = Readable.from(Buffer.from('unchanged'));
        const getObject = vi.fn().mockResolvedValue({ Body: body });
        const storage = new MongoS3LibraryStorage(
            { getObject } as unknown as S3,
            {} as Collection<any>,
            { s3Bucket: 'test' }
        );

        await expect(storage.getFileStream(library, 'script.js')).resolves.toBe(
            body
        );
        body.destroy();
    });
});
