import ContentManager from '../src/ContentManager';
import ContentStorer from '../src/ContentStorer';
import LibraryManager from '../src/LibraryManager';
import TemporaryFileManager from '../src/TemporaryFileManager';
import { IContentMetadata } from '../src/types';
import User from './User';

function setup() {
    const host = { machineName: 'Test.Host', majorVersion: 1, minorVersion: 0 };
    const metadata = {
        mainLibrary: host.machineName,
        preloadedDependencies: [host]
    } as IContentMetadata;
    const libraries = new LibraryManager(null);
    vi.spyOn(libraries, 'getSemantics').mockResolvedValue([
        {
            name: 'slides',
            type: 'list',
            field: { name: 'image', type: 'image' }
        }
    ]);
    const content = new ContentManager(null, null);
    const slides = (...paths: string[]) => paths.map((path) => ({ path }));
    vi.spyOn(content, 'getContentParameters').mockResolvedValue({
        slides: slides('a.png', 'b.png', 'a.png', 'c.png', 'a.png', 'c.png')
    });
    vi.spyOn(content, 'getContentMetadata').mockResolvedValue(metadata);
    vi.spyOn(content, 'createOrUpdateContent').mockResolvedValue('1');
    const remove = vi.spyOn(content, 'deleteContentFile').mockResolvedValue();
    const storer = new ContentStorer(
        content,
        libraries,
        new TemporaryFileManager(null, null, null)
    );
    const save = () =>
        storer.addOrUpdateContent(
            '1',
            { slides: slides('c.png') },
            metadata,
            host,
            new User()
        );
    return { save, remove };
}

it('deletes a shared image once and keeps images still used by another slide', async () => {
    const { save, remove } = setup();
    await save();
    expect(remove.mock.calls).toEqual([
        ['1', 'a.png'],
        ['1', 'b.png']
    ]);
});

it('retries a failed deletion at the next reference only until it succeeds', async () => {
    const { save, remove } = setup();
    remove.mockRejectedValueOnce(new Error('delete failed'));
    await expect(save()).resolves.toBe('1');
    expect(remove.mock.calls).toEqual([
        ['1', 'a.png'],
        ['1', 'b.png'],
        ['1', 'a.png']
    ]);
});
