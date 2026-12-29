import { open } from 'fs/promises';

/**
 * Makes the next new file fail after a part of its content was written, like on a
 * full disk. The test must call `vi.mock('fs/promises', { spy: true })`.
 * @param whileWriting (optional) is called when the file is incomplete
 * @returns the error
 */
export function failNextWrite(whileWriting?: () => Promise<void>): Error {
    const error = Object.assign(new Error('no space left on /private/path'), {
        code: 'ENOSPC'
    });
    vi.mocked(open).mockImplementationOnce(async (...args) => {
        const original =
            await vi.importActual<typeof import('fs/promises')>('fs/promises');
        const file = await original.open(...args);
        const write = file.writeFile.bind(file);
        file.writeFile = async () => {
            await write('[{"par');
            await whileWriting?.();
            throw error;
        };
        return file;
    });
    return error;
}
