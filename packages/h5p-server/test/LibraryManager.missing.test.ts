import DependencyGetter from '../src/DependencyGetter';
import H5PEditor from '../src/H5PEditor';
import H5pError from '../src/helpers/H5pError';
import CachedLibraryStorage from '../src/implementation/cache/CachedLibraryStorage';
import FileLibraryStorage from '../src/implementation/fs/FileLibraryStorage';
import H5PConfig from '../src/implementation/H5PConfig';
import InstalledLibrary from '../src/InstalledLibrary';
import LibraryManager from '../src/LibraryManager';
import LibraryName from '../src/LibraryName';

const missing = new LibraryName('H5P.Missing', 1, 0);
const available = new InstalledLibrary('H5P.Example', 1, 0, 3);
const missingError = new H5pError('library-not-found', {}, 404);

function storageFixture() {
    return new FileLibraryStorage(`${__dirname}/../../../test/data/libraries`);
}

it('skips missing metadata without dropping other installed versions', async () => {
    const storage = storageFixture();
    vi.spyOn(storage, 'getInstalledLibraryNames').mockResolvedValue([
        missing,
        new LibraryName('H5P.Example', 1, 1),
        available
    ]);
    vi.spyOn(storage, 'getLibrary')
        .mockRejectedValueOnce(missingError)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(available);
    const libraries = await new LibraryManager(
        storage
    ).listInstalledLibraries();
    expect(Object.keys(libraries)).toEqual(['H5P.Example']);
    expect(libraries['H5P.Example']).toMatchObject([
        { minorVersion: 0, patchVersion: 3 }
    ]);
});

it('does not hide a storage outage by returning a partial list', async () => {
    const storage = storageFixture();
    const failure = new H5pError('read-failed', {}, 500);
    vi.spyOn(storage, 'getInstalledLibraryNames').mockResolvedValue([missing]);
    vi.spyOn(storage, 'getLibrary').mockRejectedValue(failure);
    const manager = new LibraryManager(storage);
    await expect(manager.listInstalledLibraries()).rejects.toBe(failure);
    await expect(manager.getLibrary(missing)).resolves.toBeUndefined();
});

function editorFixture() {
    const storage = storageFixture();
    const editor = new H5PEditor(
        null,
        new H5PConfig(),
        storage,
        null,
        null,
        undefined,
        undefined,
        { enableLibraryNameLocalization: true }
    );
    const manager = editor.libraryManager;
    vi.spyOn(manager, 'libraryExists').mockResolvedValue(true);
    vi.spyOn(manager, 'listAddons').mockResolvedValue([]);
    vi.spyOn(manager, 'getSemantics').mockResolvedValue([]);
    vi.spyOn(manager, 'listLanguages').mockResolvedValue([]);
    vi.spyOn(manager, 'getLanguage').mockResolvedValue(null);
    vi.spyOn(manager, 'getUpgradesScriptPath').mockResolvedValue(null);
    // The asset lookup succeeds before the separate editor metadata lookup.
    const read = vi
        .spyOn(storage, 'getLibrary')
        .mockResolvedValueOnce(available);
    return { editor, read };
}

it('reports 404 when the library disappears after loading its assets', async () => {
    const { editor, read } = editorFixture();
    read.mockResolvedValueOnce(undefined);
    await expect(
        editor.getLibraryData('H5P.Example', '1', '0', 'de')
    ).rejects.toMatchObject({
        errorId: 'library-not-found',
        httpStatusCode: 404
    });
});

it('reports unexpected editor metadata errors without exposing storage details', async () => {
    const { editor, read } = editorFixture();
    read.mockRejectedValueOnce(new Error('internal storage detail'));
    await expect(
        editor.getLibraryData('H5P.Example', '1', '0')
    ).rejects.toMatchObject({
        errorId: 'invalid-library-json-file',
        httpStatusCode: 500,
        replacements: { name: 'H5P.Example-1.0' },
        message: expect.not.stringContaining('internal storage detail')
    });
});

it('reports missing metadata through the cache and retries after installation', async () => {
    const storage = storageFixture();
    vi.spyOn(storage, 'getLibrary')
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(available);
    const cached = new CachedLibraryStorage(storage);
    await expect(cached.getLibrary(available)).rejects.toMatchObject({
        errorId: 'library-not-found',
        httpStatusCode: 404
    });
    await expect(cached.getLibrary(available)).resolves.toMatchObject(
        available
    );
});

it('ignores absent client dependencies whether storage returns undefined or throws 404', async () => {
    const storage = storageFixture();
    vi.spyOn(storage, 'getLibrary')
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(missingError)
        .mockResolvedValueOnce(available);
    const libraries = await new DependencyGetter(storage).getDependentLibraries(
        [missing, new LibraryName('H5P.Other', 1, 0), available],
        { preloaded: true }
    );
    expect(libraries.map((library) => library.machineName)).toEqual([
        'H5P.Example'
    ]);
});
