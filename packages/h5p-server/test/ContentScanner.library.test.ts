import { ContentFileScanner } from '../src/ContentFileScanner';
import FileLibraryStorage from '../src/implementation/fs/FileLibraryStorage';
import LibraryManager from '../src/LibraryManager';
import SemanticsEnforcer from '../src/SemanticsEnforcer';
import { ISemanticsEntry } from '../src/types';

const host = { machineName: 'Test.Host', majorVersion: 1, minorVersion: 0 };

function createLibraryManager(): LibraryManager {
    const manager = new LibraryManager(
        new FileLibraryStorage('test/data/libraries')
    );
    const field: ISemanticsEntry = {
        name: 'media',
        type: 'library',
        options: ['H5P.Example1 1.1'],
        optional: true
    };
    // The child uses the checked-in example library's image semantics.
    vi.spyOn(manager, 'getSemantics').mockResolvedValueOnce([
        field,
        { name: 'items', type: 'list', field }
    ]);
    return manager;
}

function createParams() {
    return {
        media: null,
        items: [
            null,
            {
                library: 'H5P.Example1 1.1',
                params: { image: { path: 'images/photo.png' } }
            }
        ]
    };
}

it('finds files after an empty nested library field or list item', async () => {
    const scanner = new ContentFileScanner(createLibraryManager());
    const files = await scanner.scanForFiles(createParams(), host);
    expect(files.map((file) => file.filePath)).toEqual(['images/photo.png']);
});

it('removes an empty library field and preserves the populated sibling during validation', async () => {
    const enforcer = new SemanticsEnforcer(createLibraryManager());
    const params = createParams();
    const populatedSibling = createParams().items[1];
    await enforcer.enforceSemanticStructure(params, host);
    expect(params).not.toHaveProperty('media');
    expect(params.items).toContainEqual(populatedSibling);
});

it('skips an empty library name while scanning a selected parent and its siblings', async () => {
    const manager = createLibraryManager();
    const emptyName = { library: '', params: {} };
    const files = await new ContentFileScanner(manager).scanForFiles(
        { media: emptyName, items: [emptyName, createParams().items[1]] },
        host
    );
    expect(files.map((file) => file.filePath)).toEqual(['images/photo.png']);
});

it('continues to reject a nonempty malformed library name', async () => {
    const scanner = new ContentFileScanner(createLibraryManager());
    await expect(
        scanner.scanForFiles({ media: { library: 'bad name' } }, host)
    ).rejects.toMatchObject({
        errorId: 'invalid-ubername-pattern'
    });
});

describe('required library list entries with populated parameters', () => {
    const field: ISemanticsEntry = {
        name: 'activity',
        type: 'library',
        options: ['H5P.Example1 1.1']
    };
    const sibling = createParams().items[1];
    const media = { image: { path: 'images/example.png' } };

    function managerFor(item: ISemanticsEntry) {
        const manager = new LibraryManager(null);
        vi.spyOn(manager, 'getSemantics')
            .mockResolvedValueOnce([
                { name: 'items', type: 'list', field: item }
            ])
            .mockResolvedValue([{ name: 'image', type: 'image' }]);
        return manager;
    }

    it.each([undefined, null, ''])(
        'reports the missing selection (%s) in a flattened group before saving',
        async (library) => {
            const manager = managerFor({
                name: 'item',
                type: 'group',
                fields: [field]
            });
            const items = [sibling, { library, params: media }];
            await expect(
                new SemanticsEnforcer(manager).enforceSemanticStructure(
                    { items },
                    host
                )
            ).rejects.toMatchObject({
                errorId: 'missing-library-name',
                httpStatusCode: 400,
                replacements: { path: '$.items[1].library' }
            });
            expect(items).toEqual([sibling, { library, params: media }]);
        }
    );

    const group: ISemanticsEntry = {
        name: 'item',
        type: 'group',
        fields: [field, { name: 'flag', type: 'boolean' }]
    };

    it.each([undefined, null, ''])(
        'rejects a populated field with no library (%s) instead of deleting it from a list group',
        async (library) => {
            const params = {
                items: [
                    { activity: sibling },
                    { activity: { library, params: media } }
                ]
            };
            const original = structuredClone(params);
            await expect(
                new SemanticsEnforcer(
                    managerFor(group)
                ).enforceSemanticStructure(params, host)
            ).rejects.toMatchObject({
                errorId: 'missing-library-name',
                httpStatusCode: 400,
                replacements: { path: '$.items[1].activity.library' }
            });
            expect(params).toEqual(original);
        }
    );

    it('keeps empty, optional and conditional group selections compatible', async () => {
        const conditional = {
            ...field,
            name: 'hidden',
            showWhen: { rules: [] }
        };
        const item = {
            ...group,
            fields: [
                field,
                { ...field, name: 'extra', optional: true },
                conditional
            ]
        };
        const params = {
            items: [
                { activity: { params: {} } },
                { activity: null },
                {
                    activity: sibling,
                    extra: { params: media },
                    hidden: { params: media }
                }
            ]
        };
        await new SemanticsEnforcer(managerFor(item)).enforceSemanticStructure(
            params,
            host
        );
        expect(params.items).toEqual([{}, {}, { activity: sibling }]);
    });

    it('keeps old content readable while rejecting the same incomplete list on write', async () => {
        const params = { items: [{ params: media }, sibling] };
        const files = await new ContentFileScanner(
            managerFor(field)
        ).scanForFiles(params, host);
        expect(files.map((file) => file.filePath)).toEqual([
            'images/photo.png'
        ]);
        await expect(
            new SemanticsEnforcer(managerFor(field)).enforceSemanticStructure(
                params,
                host
            )
        ).rejects.toMatchObject({
            errorId: 'missing-library-name',
            replacements: { path: '$.items[0].library' }
        });
    });

    it('allows empty placeholders and optional selections', async () => {
        const params = {
            items: [null, {}, { library: '', params: {} }, sibling]
        };
        await new SemanticsEnforcer(managerFor(field)).enforceSemanticStructure(
            params,
            host
        );
        expect(params.items[3]).toEqual(sibling);
        await new SemanticsEnforcer(
            managerFor({ ...field, optional: true })
        ).enforceSemanticStructure(
            { items: [{ params: media }, sibling] },
            host
        );
    });
});
