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
