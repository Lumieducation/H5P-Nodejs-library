import ContentTypeCache from '../src/ContentTypeCache';
import ContentTypeInformationRepository from '../src/ContentTypeInformationRepository';
import SimpleTranslator from '../src/helpers/SimpleTranslator';
import H5PConfig from '../src/implementation/H5PConfig';
import InMemoryStorage from '../src/implementation/InMemoryStorage';
import { LaissezFairePermissionSystem } from '../src/implementation/LaissezFairePermissionSystem';
import FileLibraryStorage from '../src/implementation/fs/FileLibraryStorage';
import InstalledLibrary from '../src/InstalledLibrary';
import LibraryManager from '../src/LibraryManager';
import User from './User';

const machineName = 'Example.Quiz.Choice';

describe('library translation keys', () => {
    it.each([
        ['hub:Example_Quiz_Choice.title', 1],
        ['library-metadata:Example_Quiz_Choice.title', 2],
        ['library-metadata:Example_Quiz.Choice.title', 4]
    ] as const)(
        'stops looking up a title after finding %s',
        async (key, calls) => {
            const storage = new FileLibraryStorage('unused');
            vi.spyOn(storage, 'getLibrary').mockResolvedValue(
                new InstalledLibrary(machineName, 1, 0, 0, false, {
                    title: 'Choice'
                })
            );
            const translate = vi.fn((candidate: string) =>
                candidate === key ? 'Auswahl' : candidate
            );
            const manager = new LibraryManager(
                storage,
                undefined,
                undefined,
                undefined,
                translate
            );
            const library = await manager.getLibrary(
                { machineName, majorVersion: 1, minorVersion: 0 },
                'de'
            );
            expect(library.title).toBe('Auswahl');
            expect(translate).toHaveBeenCalledTimes(calls);
        }
    );

    it('uses the Hub translation source format for fields and keywords', async () => {
        const storage = new InMemoryStorage();
        const config = new H5PConfig(storage);
        await storage.save('contentTypeCache', [
            {
                machineName,
                title: 'Choice',
                summary: 'A quiz',
                description: 'Select one answer',
                keywords: ['drag and drop', 'two_word_key', 'other keyword']
            },
            {
                machineName: 'Example.Other',
                title: 'Other',
                keywords: ['word one two', 'three_four_five', 'untranslated']
            },
            {
                machineName: 'Example.Quiz.Legacy',
                title: 'Legacy',
                summary: 'A quiz',
                description: 'Details',
                keywords: ['one_two_three']
            }
        ]);
        const translator = new SimpleTranslator({
            hub: {
                Example_Quiz_Choice: {
                    title: 'Auswahl',
                    summary: 'Ein Quiz',
                    description: 'Eine Antwort auswählen',
                    keywords: {
                        drag_and_drop: 'Zuordnen',
                        two_word_key: 'Schlüssel'
                    }
                },
                Example_Other: {
                    title: 'Andere',
                    keywords: {
                        'word one two': 'Drei Wörter',
                        'three four five': 'Drei vier fünf'
                    }
                },
                'Example_Quiz.Legacy': {
                    title: 'Ältere Version',
                    summary: 'Ein Quiz',
                    description: 'Einzelheiten',
                    keywords: { 'one two_three': 'Eins zwei drei' }
                }
            }
        });
        const libraries = new FileLibraryStorage('unused');
        vi.spyOn(libraries, 'getInstalledLibraryNames').mockResolvedValue([]);
        const repository = new ContentTypeInformationRepository(
            new ContentTypeCache(config, storage),
            new LibraryManager(libraries),
            config,
            new LaissezFairePermissionSystem(),
            translator.t
        );

        const localized = await repository.get(new User(), 'de');
        expect(localized.libraries).toMatchObject([
            {
                machineName,
                title: 'Auswahl',
                summary: 'Ein Quiz',
                description: 'Eine Antwort auswählen',
                keywords: ['Zuordnen', 'Schlüssel', 'other keyword']
            },
            {
                title: 'Andere',
                keywords: ['Drei Wörter', 'Drei vier fünf', 'untranslated']
            },
            {
                title: 'Ältere Version',
                summary: 'Ein Quiz',
                description: 'Einzelheiten',
                keywords: ['Eins zwei drei']
            }
        ]);
        const original = await repository.get(new User(), 'en');
        expect(original.libraries[0].title).toBe('Choice');
    });
});
