import {
    checkFilename,
    sanitizeFilename
} from '../../src/implementation/fs/filenameUtils';
import filenameGenerator from '../../src/helpers/FilenameGenerator';

describe('FilenameGenerator', () => {
    it.each([
        ['写真/example.png', 'f/example.png'],
        ['images/写真/図/例.png', 'images/f/f/file.png'],
        ['images/写真-album/example.png', 'images/-album/example.png'],
        ['images/example.png', 'images/example.png'],
        ['example.png', 'example.png']
    ])('keeps the sanitized path relative for %s', (filename, expected) => {
        expect(sanitizeFilename(filename, 255)).toBe(expected);
    });

    it('respects custom character and separator rules', () => {
        expect(
            sanitizeFilename('写真/example.png', 255, /[^a-z0-9./-]/gi)
        ).toBe('f/example.png');
        expect(sanitizeFilename('写真/example.png', 255, /[^a-z0-9.-]/gi)).toBe(
            'example.png'
        );
        expect(
            sanitizeFilename('写真/example.png', 255, /[^a-eg-z0-9./-]/gi)
        ).toBe('/example.png');
    });

    it.each(['/example.png', '../example.png', 'images/../example.png'])(
        'still rejects an unsafe path %s',
        async (filename) => {
            await expect(
                filenameGenerator(
                    filename,
                    (name) => sanitizeFilename(name, 255),
                    async (name) => {
                        checkFilename(name);
                        return false;
                    }
                )
            ).rejects.toMatchObject({ httpStatusCode: 400 });
        }
    );

    it('generates correct filenames', async () => {
        const newFilename = await filenameGenerator(
            'test.jpg',
            (str) => str,
            () => new Promise((res) => res(false))
        );
        expect(/^test-[0-9a-z]{8}\.jpg$/i.test(newFilename)).toEqual(true);
    });

    it('fixes name collisions', async () => {
        let isFirst = true;
        let firstTry = '';
        const newFilename = await filenameGenerator(
            'test.jpg',
            (str) => str,
            (f) =>
                new Promise((res) => {
                    if (isFirst) {
                        firstTry = f;
                        isFirst = false;
                        return res(true);
                    }
                    return res(false);
                })
        );
        expect(/^test-[0-9a-z]{8}\.jpg$/i.test(newFilename)).toEqual(true);
        expect(firstTry).not.toEqual(newFilename);
    });

    it('detects postfixes and replaces them', async () => {
        const newFilename = await filenameGenerator(
            'test-1234ABCD.jpg',
            (str) => str,
            () => new Promise((res) => res(false))
        );
        expect(/^test-[0-9a-z]{8}\.jpg$/i.test(newFilename)).toEqual(true);
    });

    it("doesn't append multiple postfixes", async () => {
        let filename = 'test-1234ABCD.jpg';
        for (let x = 0; x < 100; x++) {
            // eslint-disable-next-line no-await-in-loop
            filename = await filenameGenerator(
                filename,
                (str) => str,
                () => new Promise((res) => res(false))
            );
        }
        expect(/^test-[0-9a-z]{8}\.jpg$/i.test(filename)).toEqual(true);
    });
});
