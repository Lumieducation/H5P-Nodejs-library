import { createReadStream } from 'fs';
import { Readable } from 'stream';
import { S3 } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';

import MongoS3ContentStorage from '../src/MongoS3ContentStorage';
import S3TemporaryFileStorage from '../src/S3TemporaryFileStorage';
import User from './User';

describe('S3 media filenames', () => {
    const user = new User();
    const s3 = {
        headObject: vi.fn(),
        getObject: vi.fn(),
        deleteObject: vi.fn()
    };

    function stores(invalidCharactersRegexp?: RegExp) {
        const client = s3 as unknown as S3;
        const options = { s3Bucket: 'test', invalidCharactersRegexp };
        return {
            temporary: new S3TemporaryFileStorage(client, options),
            content: new MongoS3ContentStorage(client, null, options)
        };
    }

    afterEach(() => vi.restoreAllMocks());

    it('can store and retrieve names retained by a relaxed character rule', async () => {
        const { temporary, content } = stores(/[^a-z0-9./ é-]/gi);
        const filename = 'images/café sample.png';
        expect(temporary.sanitizeFilename(filename)).toBe(filename);
        expect(content.sanitizeFilename(filename)).toBe(filename);

        const done = vi
            .spyOn(Upload.prototype, 'done')
            .mockResolvedValue({ $metadata: {} });
        const stream = createReadStream(__filename);
        const expires = new Date();
        try {
            await expect(
                temporary.saveFile(filename, stream, user, expires)
            ).resolves.toMatchObject({ filename, ownedByUserId: user.id });
            await content.addFile('item', filename, stream, user);
            expect(done).toHaveBeenCalledTimes(2);
        } finally {
            stream.destroy();
        }

        s3.headObject.mockResolvedValue({ ContentLength: 42 });
        expect(await temporary.fileExists(filename, user)).toBe(true);
        expect(await content.fileExists('item', filename)).toBe(true);
        expect((await temporary.getFileStats(filename, user)).size).toBe(42);
        expect((await content.getFileStats('item', filename, user)).size).toBe(
            42
        );

        const body = Readable.from('example');
        s3.getObject.mockResolvedValue({ Body: body });
        expect(await temporary.getFileStream(filename, user)).toBe(body);
        expect(await content.getFileStream('item', filename, user)).toBe(body);
        expect(s3.getObject).toHaveBeenCalledWith(
            expect.objectContaining({ Key: 'item/' + filename })
        );
        await temporary.deleteFile(filename, user.id);
        expect(s3.deleteObject).toHaveBeenCalledWith({
            Bucket: 'test',
            Key: filename
        });
    });

    it('keeps existing names accessible when sanitization removes more characters', async () => {
        const { temporary, content } = stores(/-/g);
        const filename = 'old-name.png';
        s3.headObject.mockResolvedValue({ ContentLength: 42 });
        expect(temporary.sanitizeFilename(filename)).toBe('oldname.png');
        expect(await temporary.fileExists(filename, user)).toBe(true);
        expect(await content.fileExists('item', filename)).toBe(true);
    });

    it.each([
        ['space here.png', undefined],
        ['café!.png', /!/g],
        ['/café sample.png', /!/g],
        ['../café sample.png', /!/g],
        ['folder\\file.png', /!/g],
        ['C:/drive.png', /!/g],
        ['line\nbreak.png', /!/g]
    ] as const)('rejects %j before accessing S3', async (filename, pattern) => {
        const { temporary, content } = stores(pattern);
        const error = { errorId: 'illegal-filename', httpStatusCode: 400 };
        await expect(
            temporary.fileExists(filename, user)
        ).rejects.toMatchObject(error);
        await expect(
            content.fileExists('item', filename)
        ).rejects.toMatchObject(error);
        expect(s3.headObject).not.toHaveBeenCalled();
    });
});
