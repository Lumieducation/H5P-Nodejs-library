import { ReadStream } from 'fs';
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { buffer } from 'stream/consumers';

import ContentStorer from '../src/ContentStorer';
import LibraryManager from '../src/LibraryManager';
import TemporaryFileManager from '../src/TemporaryFileManager';
import {
    FileSanitizerResult,
    IContentMetadata,
    IFileSanitizer
} from '../src/types';
import User from './User';

const host = { machineName: 'Test.Host', majorVersion: 1, minorVersion: 0 };
const metadata = {
    mainLibrary: host.machineName,
    preloadedDependencies: [host]
} as IContentMetadata;
const image = Buffer.from('89504e470d0a1a0a', 'hex');
let directory: string;

beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'h5p-staging-'));
    const content = join(directory, 'content');
    await mkdir(content);
    await writeFile(join(content, 'image.png'), image);
    await writeFile(
        join(content, 'content.json'),
        JSON.stringify({ image: { path: 'image.png' } })
    );
});

afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
});

function setup(fileSanitizers: IFileSanitizer[] = []) {
    const libraries = new LibraryManager(null);
    vi.spyOn(libraries, 'getSemantics').mockResolvedValue([
        { name: 'image', type: 'image' }
    ]);
    const addFile = vi.fn(async (_name: string, stream: ReadStream) => {
        expect(await buffer(stream)).toEqual(image);
        return 'stored.png';
    });
    const storer = new ContentStorer(
        undefined,
        libraries,
        { addFile } as unknown as TemporaryFileManager,
        { fileSanitizers }
    );
    return {
        addFile,
        stage: () =>
            storer.copyFromDirectoryToTemporary(metadata, directory, new User())
    };
}

it('closes an unread package stream when temporary storage rejects', async () => {
    const { addFile, stage } = setup();
    const failure = new Error('write rejected');
    addFile.mockRejectedValueOnce(failure);
    await expect(stage()).rejects.toBe(failure);
    const stream = addFile.mock.calls[0][1];
    try {
        expect(stream.destroyed).toBe(true);
    } finally {
        stream.destroy();
    }
});

it('reports a package read failure before handing a missing file to storage', async () => {
    const { addFile, stage } = setup([
        {
            name: 'remove-after-validation',
            async sanitize(file) {
                await rm(file);
                return FileSanitizerResult.Sanitized;
            }
        }
    ]);
    await expect(stage()).rejects.toMatchObject({
        errorId: 'package-file-unavailable',
        httpStatusCode: 500
    });
    expect(addFile).not.toHaveBeenCalled();
});

it('passes the complete file to storage and marks the returned path as temporary', async () => {
    const { addFile, stage } = setup();
    const { parameters } = await stage();
    expect(parameters.image.path).toBe('stored.png#tmp');
    expect(addFile).toHaveBeenCalledTimes(1);
});
