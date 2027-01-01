import ContentManager from '../src/ContentManager';
import ContentStorer from '../src/ContentStorer';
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
const path = 'images/shared.png';
const upload = () => ({ path: `${path}#tmp` });

function setup() {
    const libraries = new LibraryManager(null);
    vi.spyOn(libraries, 'getSemantics').mockResolvedValue([
        { name: 'first', type: 'file' },
        { name: 'second', type: 'file' },
        { name: 'local', type: 'file' }
    ]);
    const temporary = {
        fileExists: vi.fn().mockResolvedValue(true),
        getFileStream: vi.fn().mockResolvedValue({ close: vi.fn() }),
        deleteFile: vi.fn().mockResolvedValue(undefined)
    };
    const writes: string[][] = [];
    const content = {
        getContentParameters: vi.fn().mockResolvedValue({}),
        getContentMetadata: vi.fn().mockResolvedValue(metadata),
        createOrUpdateContent: vi.fn(async (_metadata, params) => {
            writes.push([
                params.first.path,
                params.second.path,
                params.local.path
            ]);
            return '1';
        }),
        addContentFile: vi.fn().mockResolvedValue(undefined)
    };
    const storer = new ContentStorer(
        content as unknown as ContentManager,
        libraries,
        temporary as unknown as TemporaryFileManager
    );
    const params = { first: upload(), second: upload(), local: { path } };
    const save = (id?: string) =>
        storer.addOrUpdateContent(id, params, metadata, host, user);
    return { save, content, temporary, params, writes };
}

it('clears both missing uploads on create but leaves an unmarked path alone', async () => {
    const { save, temporary, writes } = setup();
    temporary.fileExists.mockResolvedValue(false);
    await save();
    expect(temporary.fileExists).toHaveBeenCalledTimes(1);
    expect(temporary.getFileStream).not.toHaveBeenCalled();
    expect(writes).toEqual([
        [path, path, path],
        ['', '', path]
    ]);
});

it('clears both references after one rejected write without deleting the source', async () => {
    const { save, content, temporary, writes } = setup();
    content.addContentFile.mockRejectedValue(new Error('copy failed'));
    await save('1');
    expect(content.addContentFile).toHaveBeenCalledTimes(1);
    expect(temporary.deleteFile).not.toHaveBeenCalled();
    expect(writes).toEqual([
        [path, path, path],
        ['', '', path]
    ]);
});

it.each(['first', 'second'] as const)(
    'checks the URL exception independently when the %s field is a video link',
    async (field) => {
        const { save, params, temporary, writes } = setup();
        Object.assign(params[field], { mime: 'video/youtube' });
        temporary.getFileStream.mockRejectedValue(new Error('read failed'));
        await save();
        expect(temporary.getFileStream).toHaveBeenCalledTimes(1);
        expect(writes).toEqual([
            [path, path, path],
            field === 'first' ? [path, '', path] : ['', path, path]
        ]);
    }
);

it('copies and cleans up a shared upload once on update', async () => {
    const { save, content, temporary, writes } = setup();
    await save('1');
    expect(content.addContentFile).toHaveBeenCalledTimes(1);
    expect(temporary.deleteFile).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([[path, path, path]]);
});

it('keeps previously stored media without a temporary copy', async () => {
    const { save, content, temporary, writes } = setup();
    content.getContentParameters.mockResolvedValue({ first: { path } });
    await save('1');
    expect(temporary.fileExists).not.toHaveBeenCalled();
    expect(writes).toEqual([[path, path, path]]);
});

it('keeps a different upload when only the shared path fails', async () => {
    const { save, params, temporary, content, writes } = setup();
    const other = 'images/other.png';
    params.local.path = `${other}#tmp`;
    temporary.fileExists.mockImplementation(async (name) => name === other);
    await save();
    expect(content.addContentFile).toHaveBeenCalledTimes(1);
    expect(content.addContentFile).toHaveBeenCalledWith(
        '1',
        other,
        expect.anything(),
        user
    );
    expect(writes).toEqual([
        [path, path, other],
        ['', '', other]
    ]);
});

it('does not rewrite parameters when both fields contain a link', async () => {
    const { save, params, temporary, writes } = setup();
    const link = 'example.org/video';
    params.first.path = `${link}#tmp`;
    params.second.path = params.first.path;
    temporary.fileExists.mockResolvedValue(false);
    await save();
    expect(writes).toEqual([[link, link, path]]);
});
