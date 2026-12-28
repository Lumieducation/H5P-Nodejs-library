import FileLibraryStorage from '../src/implementation/fs/FileLibraryStorage';
import LibraryManager from '../src/LibraryManager';
import LibraryName from '../src/LibraryName';
import type { ISemanticsEntry } from '../src/types';

const library = LibraryName.fromUberName('Test.Example-1.0');

describe('LibraryManager with storage that reuses cached values', () => {
    it('isolates nested mutations by the semantics hook on every read', async () => {
        const storage = new FileLibraryStorage('test/data/libraries');
        const stored: ISemanticsEntry[] = [
            { name: 'group', type: 'group', fields: [] }
        ];
        vi.spyOn(storage, 'getFileAsJson').mockResolvedValue(stored);
        const manager = new LibraryManager(
            storage,
            undefined,
            (_lib, entries) => {
                entries[0].fields.push({ name: 'title', type: 'text' });
                return entries;
            }
        );

        const first = await manager.getSemantics(library);
        const second = await manager.getSemantics(library);

        expect(first[0].fields).toEqual([{ name: 'title', type: 'text' }]);
        expect(second).toEqual(first);
        expect(stored[0].fields).toEqual([]);
    });

    it('adds English without writing to the stored language list', async () => {
        const storage = new FileLibraryStorage('test/data/libraries');
        const stored = ['de', 'fr'];
        vi.spyOn(storage, 'getLanguages').mockResolvedValue(stored);
        const manager = new LibraryManager(storage);

        expect(await manager.listLanguages(library)).toEqual([
            'de',
            'fr',
            'en'
        ]);
        expect(stored).toEqual(['de', 'fr']);
    });

    it('keeps the original order and isolates callers when English is present', async () => {
        const storage = new FileLibraryStorage('test/data/libraries');
        const stored = ['de', 'en', 'fr'];
        vi.spyOn(storage, 'getLanguages').mockResolvedValue(stored);
        const manager = new LibraryManager(storage);

        const languages = await manager.listLanguages(library);
        languages.pop();

        expect(await manager.listLanguages(library)).toEqual([
            'de',
            'en',
            'fr'
        ]);
    });
});
