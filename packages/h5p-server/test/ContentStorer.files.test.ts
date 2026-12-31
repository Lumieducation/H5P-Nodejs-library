import { Readable } from 'stream';

import ContentManager from '../src/ContentManager';
import ContentStorer from '../src/ContentStorer';
import LibraryManager from '../src/LibraryManager';
import TemporaryFileManager from '../src/TemporaryFileManager';
import { IContentMetadata } from '../src/types';
import User from './User';

const library = {
    machineName: 'H5P.Example',
    majorVersion: 1,
    minorVersion: 0
};
const metadata: IContentMetadata = {
    mainLibrary: library.machineName,
    preloadedDependencies: [library],
    title: 'Example',
    language: 'en',
    defaultLanguage: 'en',
    license: 'U',
    embedTypes: ['div']
};

function files(...paths: string[]) {
    return { files: paths.map((path) => ({ path })) };
}

function setup(previous: ReturnType<typeof files>) {
    const manager = new ContentManager(null, null);
    const libraries = new LibraryManager(null);
    const temporary = new TemporaryFileManager(null, null, null);
    vi.spyOn(libraries, 'getSemantics').mockResolvedValue([
        {
            name: 'files',
            type: 'list',
            field: { name: 'item', type: 'file' }
        }
    ]);
    vi.spyOn(manager, 'getContentParameters').mockResolvedValue(previous);
    vi.spyOn(manager, 'getContentMetadata').mockResolvedValue(metadata);
    vi.spyOn(manager, 'createOrUpdateContent').mockResolvedValue('1');
    const copy = vi.spyOn(manager, 'addContentFile').mockResolvedValue();
    const remove = vi.spyOn(manager, 'deleteContentFile').mockResolvedValue();
    vi.spyOn(temporary, 'fileExists').mockResolvedValue(true);
    vi.spyOn(temporary, 'getFileStream').mockImplementation(async () =>
        Readable.from([])
    );
    const discard = vi.spyOn(temporary, 'deleteFile').mockResolvedValue();
    const storer = new ContentStorer(manager, libraries, temporary);
    const update = (params: ReturnType<typeof files>) =>
        storer.addOrUpdateContent('1', params, metadata, library, new User());
    return { update, copy, remove, discard };
}

it('copies each new upload once in first-use order and clears every temporary marker', async () => {
    const { update, copy, remove, discard } = setup(files('kept.txt'));
    const params = files('z.txt#tmp', 'kept.txt#tmp', 'a.txt#tmp', 'z.txt#tmp');
    await update(params);

    expect(params).toEqual(files('z.txt', 'kept.txt', 'a.txt', 'z.txt'));
    expect(copy.mock.calls.map(([, path]) => path)).toEqual(['z.txt', 'a.txt']);
    expect(discard.mock.calls.map(([path]) => path)).toEqual([
        'z.txt',
        'a.txt'
    ]);
    expect(remove).not.toHaveBeenCalled();
});

it('cleans up removed references in original order even after a failed deletion', async () => {
    const { update, remove } = setup(
        files('z.txt', 'kept.txt', 'a.txt', 'z.txt')
    );
    remove.mockRejectedValueOnce(new Error('delete failed'));
    await update(files('kept.txt', 'kept.txt'));

    expect(remove.mock.calls.map(([, path]) => path)).toEqual([
        'z.txt',
        'a.txt',
        'z.txt'
    ]);
});
