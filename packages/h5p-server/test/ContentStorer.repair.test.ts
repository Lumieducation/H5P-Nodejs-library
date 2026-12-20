import { ContentFileScanner } from '../src/ContentFileScanner';
import ContentManager from '../src/ContentManager';
import ContentStorer from '../src/ContentStorer';
import LibraryManager from '../src/LibraryManager';
import { IContentMetadata, ISemanticsEntry } from '../src/types';
import User from './User';

const host = { machineName: 'Test.Host', majorVersion: 1, minorVersion: 0 };
const metadata = {
    mainLibrary: host.machineName,
    preloadedDependencies: [host]
} as IContentMetadata;
const user = new User();
const image = { path: 'images/sample.png' };
const child = { library: 'Test.Child 1.0', params: { image } };

function setup(library: string | null = null) {
    const old = { items: [{ ...child, library }] };
    const manager = new LibraryManager(null);
    const fields: ISemanticsEntry[] = [
        {
            type: 'list',
            name: 'items',
            field: {
                name: 'activity',
                type: 'library',
                options: [child.library]
            }
        }
    ];
    vi.spyOn(manager, 'getSemantics').mockImplementation(async (name) =>
        name.machineName === host.machineName
            ? fields
            : [{ type: 'image', name: 'image' }]
    );
    const content = {
        getContentParameters: vi.fn().mockResolvedValue(old),
        getContentMetadata: vi.fn().mockResolvedValue(metadata),
        getContentFileStats: vi.fn().mockResolvedValue({ size: 1 }),
        createOrUpdateContent: vi.fn().mockResolvedValue('1')
    };
    const storer = new ContentStorer(
        content as unknown as ContentManager,
        manager,
        undefined
    );
    return {
        manager,
        content,
        old,
        save: (params: object) =>
            storer.addOrUpdateContent('1', params, metadata, host, user)
    };
}

it('checks a newly visible file once before replacing a stored null library name', async () => {
    const { save, content } = setup();
    await expect(save({ items: [child, child] })).resolves.toBe('1');
    expect(content.getContentFileStats).toHaveBeenCalledTimes(1);
    expect(content.getContentFileStats).toHaveBeenCalledWith(
        '1',
        image.path,
        user
    );
    expect(content.createOrUpdateContent).toHaveBeenCalledTimes(1);
});

it('leaves the previous version intact when the corrected image cannot be read', async () => {
    const { save, content } = setup();
    const error = new Error('missing image');
    content.getContentFileStats.mockRejectedValue(error);
    await expect(save({ items: [child] })).rejects.toBe(error);
    expect(content.createOrUpdateContent).not.toHaveBeenCalled();
});

it('still rejects a populated null name on write and in ordinary file scans', async () => {
    const { save, content, manager, old } = setup();
    await expect(save(old)).rejects.toMatchObject({
        errorId: 'missing-library-name'
    });
    await expect(
        new ContentFileScanner(manager).scanForFiles(old, host)
    ).rejects.toMatchObject({ errorId: 'invalid-ubername-pattern' });
    expect(content.createOrUpdateContent).not.toHaveBeenCalled();
});

it('does not ignore a nonempty malformed library name in storage', async () => {
    const { save, content } = setup('bad name');
    await expect(save({ items: [child] })).rejects.toMatchObject({
        errorId: 'invalid-ubername-pattern'
    });
    expect(content.createOrUpdateContent).not.toHaveBeenCalled();
});

it('adds no file lookups to ordinary updates', async () => {
    const { save, content } = setup(child.library);
    await expect(save({ items: [child] })).resolves.toBe('1');
    expect(content.getContentFileStats).not.toHaveBeenCalled();
});

it('keeps scanning valid siblings after the old null name and skips remote images', async () => {
    const { save, old, content } = setup();
    old.items.push(child);
    const remote = {
        ...child,
        params: { image: { path: 'https://example.org/image.png' } }
    };
    await expect(save({ items: [remote, child] })).resolves.toBe('1');
    expect(content.getContentFileStats).not.toHaveBeenCalled();
});
