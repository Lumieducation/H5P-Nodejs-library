import { Readable } from 'stream';

import ContentManager from '../src/ContentManager';
import ContentStorer from '../src/ContentStorer';
import Logger from '../src/helpers/Logger';
import LibraryManager from '../src/LibraryManager';
import TemporaryFileManager from '../src/TemporaryFileManager';
import { IContentMetadata } from '../src/types';
import User from './User';

const host = { machineName: 'Test.Host', majorVersion: 1, minorVersion: 0 };
const metadata = {
    mainLibrary: host.machineName,
    preloadedDependencies: [host]
} as IContentMetadata;
const user = new User();
const path = 'images/sample.png';

function setup() {
    const libraries = new LibraryManager(null);
    vi.spyOn(libraries, 'getSemantics').mockResolvedValue([
        { name: 'image', type: 'image' }
    ]);
    const stream = { close: vi.fn() };
    const temporary = {
        fileExists: vi.fn().mockResolvedValue(true),
        getFileStream: vi.fn().mockResolvedValue(stream),
        deleteFile: vi.fn().mockResolvedValue(undefined)
    };
    const writes: string[] = [];
    const content = {
        getContentParameters: vi.fn().mockResolvedValue({}),
        getContentMetadata: vi.fn().mockResolvedValue(metadata),
        createOrUpdateContent: vi.fn(async (_metadata, params) => {
            writes.push(params.image.path);
            return '1';
        }),
        addContentFile: vi.fn().mockResolvedValue(undefined)
    };
    const storer = new ContentStorer(
        content as unknown as ContentManager,
        libraries,
        temporary as unknown as TemporaryFileManager
    );
    const save = (id?: string) =>
        storer.addOrUpdateContent(
            id,
            { image: { path: `${path}#tmp` } },
            metadata,
            host,
            user
        );
    return { save, content, temporary, stream, writes };
}

it('keeps the permanent image when temporary cleanup fails on update', async () => {
    const { save, content, temporary, stream, writes } = setup();
    temporary.deleteFile.mockRejectedValue(new Error('private detail'));
    const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
    try {
        await expect(save('1')).resolves.toBe('1');
        expect(content.addContentFile).toHaveBeenCalledWith(
            '1',
            path,
            stream,
            user
        );
        expect(temporary.deleteFile).toHaveBeenCalledWith(path, user);
        expect(writes).toEqual([path]);
        expect(stream.close).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
            'Could not delete a temporary file after copying it to content.'
        );
    } finally {
        warn.mockRestore();
    }
});

it('still clears an uncopied image and keeps its temporary source', async () => {
    const { save, content, temporary, stream, writes } = setup();
    content.addContentFile.mockRejectedValue(new Error('copy failed'));
    await save('1');
    expect(writes).toEqual([path, '']);
    expect(temporary.deleteFile).not.toHaveBeenCalled();
    expect(stream.close).toHaveBeenCalledTimes(1);
});

it('leaves the temporary source available on first save', async () => {
    const { save, content, temporary, writes } = setup();
    await save();
    expect(content.addContentFile).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([path]);
    expect(temporary.deleteFile).not.toHaveBeenCalled();
});

it.each([undefined, '1'])(
    'releases an unread temporary stream after a rejected copy (content %s)',
    async (id) => {
        const { save, content, temporary, writes, stream } = setup();
        const unread = Readable.from(['sample']);
        temporary.getFileStream.mockResolvedValueOnce(unread);
        content.addContentFile.mockRejectedValueOnce(new Error('write denied'));

        await save(id);
        expect(content.addContentFile).toHaveBeenCalledWith(
            '1',
            path,
            unread,
            user
        );
        expect(unread.destroyed).toBe(true);
        expect(writes).toEqual([path, '']);
        expect(temporary.deleteFile).not.toHaveBeenCalled();

        await save(id);
        expect(temporary.getFileStream).toHaveBeenCalledTimes(2);
        expect(content.addContentFile).toHaveBeenLastCalledWith(
            '1',
            path,
            stream,
            user
        );
        expect(writes).toEqual([path, '', path]);
    }
);

it('does not destroy a stream already released by storage', async () => {
    const { save, content, temporary } = setup();
    const input = Readable.from(['sample']);
    const destroy = vi.spyOn(input, 'destroy');
    temporary.getFileStream.mockResolvedValueOnce(input);
    content.addContentFile.mockImplementationOnce(async () => {
        input.destroy();
        throw new Error('copy failed');
    });

    await save();
    expect(destroy).toHaveBeenCalledTimes(1);
});

it('leaves a successful handoff to the storage consumer', async () => {
    const { save, temporary, writes } = setup();
    const input = Readable.from(['sample']);
    temporary.getFileStream.mockResolvedValueOnce(input);

    try {
        await save();
        expect(writes).toEqual([path]);
        expect(input.destroyed).toBe(false);
    } finally {
        input.destroy();
    }
});
